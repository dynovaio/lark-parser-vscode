import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { LarkClient } from '../language-server';
import { LarkRule } from '../providers/LarkRuleProvider';
import { getLanguageInfo } from '../settings';
import { PlaygroundPanel } from '../webviews/PlaygroundPanel';
import { LarkDebugSession } from './LarkDebugSession';
import type { ILarkDebugConfiguration } from './types';

const MAX_INPUT_FILE_BYTES = 2 * 1024 * 1024;
const LAST_DEBUG_INPUT_KEY = 'lark.debug.lastInput';

export function resolveWorkspaceInputFile(
    workspaceRoot: string,
    configuredInputFile: string
): string | undefined {
    const trimmed = configuredInputFile.trim();
    if (!trimmed || path.isAbsolute(trimmed)) {
        return undefined;
    }
    const resolvedRoot = path.resolve(workspaceRoot);
    const candidate = path.resolve(resolvedRoot, trimmed);
    if (!candidate.startsWith(resolvedRoot + path.sep)) {
        return undefined;
    }
    try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile() || stat.size > MAX_INPUT_FILE_BYTES) {
            return undefined;
        }
        return candidate;
    } catch {
        return undefined;
    }
}

export class LarkDebugConfigurationProvider
    implements vscode.DebugConfigurationProvider, vscode.DebugAdapterDescriptorFactory
{
    private lastInputUri?: vscode.Uri;

    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly client: LarkClient,
        private readonly languageServerModule: string
    ) {}

    private async resolveInputText(
        folder: vscode.WorkspaceFolder | undefined,
        cfg: Partial<ILarkDebugConfiguration>,
        grammarPath: string
    ): Promise<string | undefined> {
        this.lastInputUri = undefined;
        if (typeof cfg.inputFile === 'string' && cfg.inputFile.trim()) {
            const root = folder?.uri.fsPath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
            const resolved = root ? resolveWorkspaceInputFile(root, cfg.inputFile) : undefined;
            if (!resolved) {
                void vscode.window.showErrorMessage(
                    'Invalid or out-of-workspace inputFile (must be a workspace-relative file <= 2 MB).'
                );
                return undefined;
            }
            this.lastInputUri = vscode.Uri.file(resolved);
            return fs.readFileSync(resolved, 'utf8');
        }
        if (typeof cfg.input === 'string') {
            return cfg.input;
        }
        const playgroundInput = PlaygroundPanel.currentPanel?.getInputForGrammar(grammarPath);
        const last =
            playgroundInput !== undefined
                ? playgroundInput
                : this.context.workspaceState.get<string>(LAST_DEBUG_INPUT_KEY, '');
        const entered = await vscode.window.showInputBox({
            title: 'Input text to debug',
            prompt: `Enter input text for ${path.basename(grammarPath)} (leave empty for EOF).`,
            value: last
        });
        if (entered !== undefined) {
            await this.context.workspaceState.update(LAST_DEBUG_INPUT_KEY, entered);
        }
        return entered;
    }

    public async resolveDebugConfiguration(
        folder: vscode.WorkspaceFolder | undefined,
        config: vscode.DebugConfiguration
    ): Promise<vscode.DebugConfiguration | undefined> {
        const cfg = config as Partial<ILarkDebugConfiguration>;
        const { id: languageId } = getLanguageInfo();

        if (!cfg.grammar) {
            const active = vscode.window.activeTextEditor?.document;
            if (!active || active.languageId !== languageId) {
                void vscode.window.showWarningMessage('Open a .lark grammar file to start debugging.');
                return undefined;
            }
            cfg.grammar = active.uri.fsPath;
        }

        const resolvedInput = await this.resolveInputText(folder, cfg, cfg.grammar);
        if (resolvedInput === undefined) {
            return undefined;
        }
        cfg.input = resolvedInput;
        cfg.type = 'lark-debug';
        cfg.request = 'launch';
        cfg.name = cfg.name || `Debug ${path.basename(cfg.grammar)}`;
        cfg.stopOnEntry = cfg.stopOnEntry ?? true;
        return cfg as vscode.DebugConfiguration;
    }

    public createDebugAdapterDescriptor(): vscode.ProviderResult<vscode.DebugAdapterDescriptor> {
        return new vscode.DebugAdapterInlineImplementation(
            new LarkDebugSession(this.client, this.languageServerModule, this.lastInputUri)
        );
    }
}

export function registerLarkDebugger(
    context: vscode.ExtensionContext,
    languageServerModule: string,
    client: LarkClient
): vscode.Disposable[] {
    const provider = new LarkDebugConfigurationProvider(context, client, languageServerModule);
    return [
        vscode.debug.registerDebugConfigurationProvider('lark-debug', provider),
        vscode.debug.registerDebugAdapterDescriptorFactory('lark-debug', provider),
        vscode.commands.registerCommand(
            `${languageServerModule}.debugGrammar`,
            async (firstArg?: unknown, secondArg?: unknown) => {
                const { id: languageId } = getLanguageInfo();
                const uri =
                    firstArg instanceof vscode.Uri
                        ? firstArg
                        : vscode.window.activeTextEditor?.document.languageId === languageId
                            ? vscode.window.activeTextEditor.document.uri
                            : undefined;
                if (!uri) {
                    void vscode.window.showWarningMessage('Open a .lark grammar file to start debugging.');
                    return false;
                }
                const startRule =
                    typeof secondArg === 'string'
                        ? secondArg
                        : firstArg instanceof LarkRule && typeof firstArg.label === 'string'
                            ? firstArg.label
                            : undefined;
                const folder = vscode.workspace.getWorkspaceFolder(uri);
                return vscode.debug.startDebugging(folder, {
                    type: 'lark-debug',
                    name: `Debug ${path.basename(uri.fsPath)}`,
                    request: 'launch',
                    grammar: uri.fsPath,
                    startRule,
                    stopOnEntry: true
                });
            }
        )
    ];
}
