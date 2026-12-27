import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { extensionLogger } from '../logger';
import { PythonEnvironment } from '../python';
import { getDocumentSelector } from '../utils';
import { getWorkspaceRoot } from '../workspace';

const FORMATTER_TIMEOUT_MS = 10000;

interface IBridgePosition {
    line: number;
    character: number;
}

interface IBridgeRange {
    start: IBridgePosition;
    end: IBridgePosition;
}

interface IBridgeEdit {
    range: IBridgeRange;
    newText: string;
}

interface IBridgeResponse {
    ok: boolean;
    edits: IBridgeEdit[];
    error?: string;
}

export class LarkFallbackFormattingProvider
    implements vscode.DocumentFormattingEditProvider, vscode.DocumentRangeFormattingEditProvider
{
    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly environment: PythonEnvironment
    ) {}

    async provideDocumentFormattingEdits(
        document: vscode.TextDocument,
        options: vscode.FormattingOptions,
        token: vscode.CancellationToken
    ): Promise<vscode.TextEdit[]> {
        return await this.runFormatterBridge(document, options, token);
    }

    async provideDocumentRangeFormattingEdits(
        document: vscode.TextDocument,
        range: vscode.Range,
        options: vscode.FormattingOptions,
        token: vscode.CancellationToken
    ): Promise<vscode.TextEdit[]> {
        return await this.runFormatterBridge(document, options, token, range);
    }

    private resolveInsertFinalNewline(
        document: vscode.TextDocument,
        options: vscode.FormattingOptions
    ): boolean {
        const dynamicValue = options['insertFinalNewline'];
        if (typeof dynamicValue === 'boolean') {
            return dynamicValue;
        }

        return vscode.workspace
            .getConfiguration('files', document.uri)
            .get<boolean>('insertFinalNewline', true);
    }

    private async resolveDiscoveryPaths(
        document: vscode.TextDocument
    ): Promise<{ sourcePath: string; cwd: string }> {
        let workspaceFsPath = this.context.extensionPath;
        try {
            const workspaceRoot = await getWorkspaceRoot();
            if (
                workspaceRoot.uri.scheme === 'file' &&
                fs.existsSync(workspaceRoot.uri.fsPath)
            ) {
                workspaceFsPath = workspaceRoot.uri.fsPath;
            }
        } catch {
            // Fall back to extensionPath if no local workspace folder exists
        }

        if (document.uri.scheme === 'file') {
            const docPath = document.uri.fsPath;
            const docDir = path.dirname(docPath);
            return {
                sourcePath: docPath,
                cwd: fs.existsSync(docDir) ? docDir : workspaceFsPath
            };
        }

        return {
            sourcePath: workspaceFsPath,
            cwd: workspaceFsPath
        };
    }

    private async runFormatterBridge(
        document: vscode.TextDocument,
        options: vscode.FormattingOptions,
        token: vscode.CancellationToken,
        range?: vscode.Range
    ): Promise<vscode.TextEdit[]> {
        if (token.isCancellationRequested) {
            return [];
        }

        const sourceText = document.getText();
        if (!sourceText) {
            return [];
        }

        let pythonPath: string;
        let useBundled: boolean;
        try {
            pythonPath = await this.environment.getInterpreterPath();
            useBundled = await this.environment.shouldUseBundledPackages();
        } catch (error) {
            extensionLogger.error(
                `Fallback formatter could not resolve a Python 3.11+ interpreter: ${error}`
            );
            return [];
        }

        const entryPointPath = path.join(
            this.context.extensionPath,
            'bundled',
            'formatter_entrypoint.py'
        );
        const { sourcePath, cwd } = await this.resolveDiscoveryPaths(document);
        const insertFinalNewline = this.resolveInsertFinalNewline(document, options);

        const args: string[] = [entryPointPath];
        if (useBundled) {
            args.push('--use-bundled');
        }
        if (sourcePath) {
            args.push('--source-path', sourcePath);
        }
        const fallbackFormatSettings = vscode.workspace
            .getConfiguration('lark', document.uri)
            .get<Record<string, unknown>>('format', {});
        if (fallbackFormatSettings && Object.keys(fallbackFormatSettings).length > 0) {
            args.push('--fallback-config-json', JSON.stringify(fallbackFormatSettings));
        }
        args.push('--tab-size', String(Math.max(1, options.tabSize || 4)));
        args.push(options.insertSpaces ? '--insert-spaces' : '--no-insert-spaces');
        args.push(
            insertFinalNewline ? '--insert-final-newline' : '--no-insert-final-newline'
        );

        if (range) {
            args.push(
                '--start-line',
                String(range.start.line),
                '--end-line',
                String(range.end.line),
                '--end-character',
                String(range.end.character)
            );
        }

        return await new Promise<vscode.TextEdit[]>((resolve) => {
            let settled = false;
            const stdoutChunks: Buffer[] = [];
            const stderrChunks: Buffer[] = [];

            const child = spawn(pythonPath, args, {
                cwd,
                stdio: ['pipe', 'pipe', 'pipe'],
                windowsHide: true
            });

            const finish = (edits: vscode.TextEdit[]) => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timeoutHandle);
                    cancelDisposable.dispose();
                    resolve(edits);
                }
            };

            const cancelDisposable = token.onCancellationRequested(() => {
                child.kill();
                finish([]);
            });

            const timeoutHandle = setTimeout(() => {
                extensionLogger.warn('Fallback Lark formatter timed out.');
                child.kill();
                finish([]);
            }, FORMATTER_TIMEOUT_MS);

            child.stdout.on('data', (chunk: Buffer) => {
                stdoutChunks.push(chunk);
            });

            child.stderr.on('data', (chunk: Buffer) => {
                stderrChunks.push(chunk);
            });

            child.stdin.on('error', (err) => {
                extensionLogger.debug(`Fallback formatter stdin closed early: ${err}`);
            });

            child.on('error', (error) => {
                extensionLogger.error(`Failed to execute fallback Lark formatter: ${error}`);
                finish([]);
            });

            child.on('close', (code) => {
                if (settled) {
                    return;
                }

                const stdoutText = Buffer.concat(stdoutChunks).toString('utf8').trim();
                const stderrText = Buffer.concat(stderrChunks).toString('utf8').trim();

                if (code !== 0) {
                    extensionLogger.error(
                        `Fallback Lark formatter exited with code ${code}: ${stderrText}`
                    );
                    finish([]);
                    return;
                }

                if (!stdoutText) {
                    finish([]);
                    return;
                }

                try {
                    const parsed = JSON.parse(stdoutText) as IBridgeResponse;
                    if (!parsed.ok) {
                        extensionLogger.debug(
                            `Fallback Lark formatter skipped edits due to syntax error: ${parsed.error ?? 'unknown error'}`
                        );
                        finish([]);
                        return;
                    }

                    const textEdits = parsed.edits.map(
                        (item) =>
                            new vscode.TextEdit(
                                new vscode.Range(
                                    new vscode.Position(
                                        item.range.start.line,
                                        item.range.start.character
                                    ),
                                    new vscode.Position(
                                        item.range.end.line,
                                        item.range.end.character
                                    )
                                ),
                                item.newText
                            )
                    );
                    finish(textEdits);
                } catch (parseError) {
                    extensionLogger.error(
                        `Failed to parse fallback formatter output: ${parseError}`
                    );
                    finish([]);
                }
            });

            child.stdin.end(sourceText, 'utf8');
        });
    }
}

export class LarkFallbackFormattingController implements vscode.Disposable {
    public readonly provider: LarkFallbackFormattingProvider;
    private formattingRegistration?: vscode.Disposable;
    private rangeFormattingRegistration?: vscode.Disposable;

    constructor(context: vscode.ExtensionContext, environment: PythonEnvironment) {
        this.provider = new LarkFallbackFormattingProvider(context, environment);
    }

    public get isActive(): boolean {
        return this.formattingRegistration !== undefined;
    }

    public setActive(active: boolean): void {
        if (active && !this.isActive) {
            const selector = getDocumentSelector();
            this.formattingRegistration = vscode.languages.registerDocumentFormattingEditProvider(
                selector,
                this.provider
            );
            this.rangeFormattingRegistration =
                vscode.languages.registerDocumentRangeFormattingEditProvider(
                    selector,
                    this.provider
                );
            extensionLogger.log(
                'Activated fallback Lark formatter (Lark Language Server is not running).'
            );
        } else if (!active && this.isActive) {
            this.disposeRegistrations();
            extensionLogger.log(
                'Deactivated fallback Lark formatter (Lark Language Server is active).'
            );
        }
    }

    private disposeRegistrations(): void {
        this.formattingRegistration?.dispose();
        this.rangeFormattingRegistration?.dispose();
        this.formattingRegistration = undefined;
        this.rangeFormattingRegistration = undefined;
    }

    public dispose(): void {
        this.disposeRegistrations();
    }
}
