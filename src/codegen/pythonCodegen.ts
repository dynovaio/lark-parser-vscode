import * as path from 'path';
import * as vscode from 'vscode';
import { LarkClient } from '../language-server';
import { extensionLogger } from '../logger';
import { getLanguageInfo } from '../settings';
import {
    deriveDefaultClassName,
    deriveStandaloneFileName,
    resolveStandaloneSaveTarget,
    validatePythonClassName
} from './codegenHelpers';
import type {
    LarkPythonStubStyle,
    LarkStandaloneFormat,
    LarkStandaloneSettingFormat
} from './types';

interface IStubStylePickItem extends vscode.QuickPickItem {
    style: LarkPythonStubStyle;
}

interface IStandaloneFormatPickItem extends vscode.QuickPickItem {
    format: LarkStandaloneFormat;
    compress: boolean;
}

const STUB_STYLE_ITEMS: readonly IStubStylePickItem[] = [
    {
        label: 'Transformer',
        description: 'Classic lark.Transformer subclass',
        detail: 'Methods receive a list of children (items) for each emitted rule or alias.',
        style: 'transformer'
    },
    {
        label: 'Transformer (@v_args(inline=True))',
        description: 'Typed inline argument signatures',
        detail: 'Methods receive unpacked child arguments matching each node arity.',
        style: 'v_args_inline'
    },
    {
        label: 'AST Dataclasses + Visitor (ast_utils)',
        description: 'Typed ast_utils.Ast nodes and Visitor',
        detail: 'Generates dataclass definitions for every emitted node plus a Visitor skeleton.',
        style: 'ast_utils'
    }
];

const STANDALONE_FORMAT_ITEMS: readonly IStandaloneFormatPickItem[] = [
    {
        label: 'Standalone Python Parser (.py)',
        description: 'Zero-dependency LALR(1) parser module',
        detail: 'Generates a readable Python file embedding the compiled LALR(1) tables.',
        format: 'python',
        compress: false
    },
    {
        label: 'Compressed Standalone Python Parser (.py)',
        description: 'Compact zlib/base64 LALR(1) parser module',
        detail: 'Reduces file size for large grammars with zero runtime dependencies.',
        format: 'python',
        compress: true
    },
    {
        label: 'Pure-JSON LALR(1) Table (.json)',
        description: 'Serialized lark-lalr-v1 table (no pickle)',
        detail: 'Safe, portable JSON representation compatible with Lark.open / memo_serialize.',
        format: 'json',
        compress: false
    }
];

function resolveGrammarDocument(uriArg?: unknown): vscode.TextDocument | undefined {
    if (uriArg instanceof vscode.Uri) {
        return vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uriArg.toString());
    }
    if (typeof uriArg === 'string') {
        return vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uriArg);
    }
    const active = vscode.window.activeTextEditor?.document;
    const { id: languageId } = getLanguageInfo();
    if (active && active.languageId === languageId) {
        return active;
    }
    return undefined;
}

async function ensureGrammarDocument(uriArg?: unknown): Promise<vscode.TextDocument | undefined> {
    const existing = resolveGrammarDocument(uriArg);
    if (existing) {
        return existing;
    }
    if (uriArg instanceof vscode.Uri) {
        return vscode.workspace.openTextDocument(uriArg);
    }
    void vscode.window.showWarningMessage('Open a .lark grammar file to run code generation.');
    return undefined;
}

function getConfiguredStartRules(doc: vscode.TextDocument): string[] | undefined {
    const configured = vscode.workspace
        .getConfiguration('lark', doc.uri)
        .get<string[]>('analysis.startRules', ['start']);
    const cleaned = configured.map((r) => r.trim()).filter((r) => r.length > 0);
    return cleaned.length > 0 ? cleaned : undefined;
}

function parseSettingFormat(value: LarkStandaloneSettingFormat): {
    format: LarkStandaloneFormat;
    compress: boolean;
} {
    if (value === 'json') {
        return { format: 'json', compress: false };
    }
    if (value === 'python-compressed') {
        return { format: 'python', compress: true };
    }
    return { format: 'python', compress: false };
}

async function handleStandaloneError(
    languageServerModule: string,
    message: string
): Promise<void> {
    const action = await vscode.window.showErrorMessage(
        message,
        'Show LALR(1) Conflict Graph'
    );
    if (action === 'Show LALR(1) Conflict Graph') {
        await vscode.commands.executeCommand(`${languageServerModule}.showLalrGraph`);
    }
}

export async function runGeneratePythonStubsCommand(
    client: LarkClient,
    uriArg?: unknown
): Promise<vscode.TextEditor | undefined> {
    const doc = await ensureGrammarDocument(uriArg);
    if (!doc) {
        return undefined;
    }

    const picked = await vscode.window.showQuickPick(STUB_STYLE_ITEMS, {
        title: 'Generate Typed Python Transformer / Visitor',
        placeHolder: 'Select the generated Python code style'
    });
    if (!picked) {
        return undefined;
    }

    const defaultName = deriveDefaultClassName(doc.uri.fsPath, picked.style);
    const enteredName = await vscode.window.showInputBox({
        title: 'Generated Python Class Name',
        prompt: 'Leave empty to use the server default class name.',
        value: defaultName,
        validateInput: validatePythonClassName
    });
    if (enteredName === undefined) {
        return undefined;
    }

    const res = await client.generatePythonStubs(doc.uri.toString(), {
        style: picked.style,
        className: enteredName.trim() || undefined
    });
    if (!res?.ok || !res.code) {
        void vscode.window.showErrorMessage(
            res?.error ?? 'Failed to generate Python stubs from the language server.'
        );
        return undefined;
    }

    const pyDoc = await vscode.workspace.openTextDocument({
        language: 'python',
        content: res.code
    });
    return vscode.window.showTextDocument(pyDoc, { viewColumn: vscode.ViewColumn.Beside });
}

export async function runGenerateStandaloneCommand(
    languageServerModule: string,
    client: LarkClient,
    uriArg?: unknown
): Promise<vscode.Uri | undefined> {
    const doc = await ensureGrammarDocument(uriArg);
    if (!doc) {
        return undefined;
    }

    const picked = await vscode.window.showQuickPick(STANDALONE_FORMAT_ITEMS, {
        title: 'Export Standalone LALR(1) Parser',
        placeHolder: 'Select the standalone parser output format'
    });
    if (!picked) {
        return undefined;
    }

    const res = await client.generateStandalone(doc.uri.toString(), {
        format: picked.format,
        startRules: getConfiguredStartRules(doc),
        compress: picked.compress
    });
    if (!res?.ok || !res.content) {
        await handleStandaloneError(
            languageServerModule,
            res?.error ?? 'Failed to export standalone LALR(1) parser.'
        );
        return undefined;
    }

    const defaultFileName = deriveStandaloneFileName(doc.uri.fsPath, picked.format);
    const defaultUri = vscode.Uri.file(path.join(path.dirname(doc.uri.fsPath), defaultFileName));
    const filters: Record<string, string[]> =
        picked.format === 'json' ? { 'JSON LALR(1) Table': ['json'] } : { 'Python Source': ['py'] };
    const targetUri = await vscode.window.showSaveDialog({ defaultUri, filters });
    if (!targetUri) {
        return undefined;
    }
    await vscode.workspace.fs.writeFile(targetUri, Buffer.from(res.content, 'utf8'));
    void vscode.window
        .showInformationMessage(`Exported standalone LALR(1) artifact to ${targetUri.fsPath}`, 'Open File')
        .then((choice) => {
            if (choice === 'Open File') {
                void vscode.workspace.openTextDocument(targetUri).then((o) => vscode.window.showTextDocument(o));
            }
        });
    return targetUri;
}

export async function handleStandaloneOnSave(
    client: LarkClient,
    doc: vscode.TextDocument
): Promise<boolean> {
    const { id: languageId } = getLanguageInfo();
    if (doc.languageId !== languageId || doc.uri.scheme !== 'file' || !client.isRunning()) {
        return false;
    }

    const config = vscode.workspace.getConfiguration('lark', doc.uri);
    if (!config.get<boolean>('codegen.standaloneOnSave', false)) {
        return false;
    }

    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    if (!folder) {
        extensionLogger.warn('Skipping standalone parser generation on save: file is outside workspace.');
        return false;
    }

    const settingFormat = config.get<LarkStandaloneSettingFormat>('codegen.standaloneFormat', 'python');
    const configuredOutput = config.get<string>('codegen.standaloneOutputPath', '');
    const { format, compress } = parseSettingFormat(settingFormat);
    const targetPath = resolveStandaloneSaveTarget(folder.uri.fsPath, doc.uri.fsPath, configuredOutput, format);
    if (!targetPath) {
        extensionLogger.warn(`Blocked standalone parser generation on save: invalid path "${configuredOutput}".`);
        return false;
    }
    const res = await client.generateStandalone(doc.uri.toString(), {
        format,
        startRules: getConfiguredStartRules(doc),
        compress
    });
    if (!res?.ok || !res.content) {
        extensionLogger.warn(`Standalone generation failed for ${doc.uri.fsPath}: ${res?.error ?? 'unknown error'}`);
        return false;
    }
    await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(targetPath)));
    await vscode.workspace.fs.writeFile(vscode.Uri.file(targetPath), Buffer.from(res.content, 'utf8'));
    extensionLogger.log(`Generated standalone LALR(1) artifact: ${targetPath}`);
    return true;
}

export function registerCodegenCommands(
    languageServerModule: string,
    client: LarkClient
): vscode.Disposable[] {
    return [
        vscode.commands.registerCommand(
            `${languageServerModule}.generatePythonStubs`,
            (uriArg?: unknown) => runGeneratePythonStubsCommand(client, uriArg)
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.generateStandalone`,
            (uriArg?: unknown) => runGenerateStandaloneCommand(languageServerModule, client, uriArg)
        ),
        vscode.workspace.onDidSaveTextDocument((doc) => {
            void handleStandaloneOnSave(client, doc);
        })
    ];
}
