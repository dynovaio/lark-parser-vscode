import * as fs from 'fs';
import * as path from 'path';
import {
    Disposable,
    Event,
    EventEmitter,
    ExtensionContext,
    OutputChannel,
    ProgressLocation,
    window,
    workspace
} from 'vscode';
import {
    Executable,
    LanguageClient,
    LanguageClientOptions,
    Middleware,
    ServerOptions,
    State,
    TransportKind
} from 'vscode-languageclient/node';
import { extensionLogger } from './logger';
import { ILarkImportEntryPayload } from './providers/LarkImportProvider';
import { PythonEnvironment } from './python';
import { getDocumentSelector } from './utils';
import { getWorkspaceRoot } from './workspace';

export class LarkClient implements Disposable {
    private client?: LanguageClient;
    private stateSubscription?: Disposable;
    private useExtensionBundle: boolean = false;
    private _isRunning: boolean = false;

    private readonly _onDidChangeRunningState = new EventEmitter<boolean>();
    public readonly onDidChangeRunningState: Event<boolean> = this._onDidChangeRunningState.event;

    public isInitialized: boolean = false;

    constructor(
        private context: ExtensionContext,
        private environment: PythonEnvironment,
        private middleware: Middleware,
        private outputChannel: OutputChannel,
        private traceOutputChannel: OutputChannel
    ) {}

    public isRunning(): boolean {
        return this.client !== undefined && this.client.state === State.Running;
    }

    private setRunningState(running: boolean): void {
        if (this._isRunning !== running) {
            this._isRunning = running;
            this._onDidChangeRunningState.fire(running);
        }
    }

    async getLanguageClient(): Promise<LanguageClient | undefined> {
        return this.isRunning() ? this.client : undefined;
    }

    async getServerWorkingDirectory(): Promise<string> {
        try {
            const workspaceRoot = await getWorkspaceRoot();
            if (
                workspaceRoot.uri.scheme === 'file' &&
                fs.existsSync(workspaceRoot.uri.fsPath)
            ) {
                return workspaceRoot.uri.fsPath;
            }
        } catch (error) {
            extensionLogger.debug(`Could not resolve workspace root for server cwd: ${error}`);
        }

        return this.context.extensionPath;
    }

    async getServerArguments(): Promise<string[]> {
        const config = workspace.getConfiguration('lark');
        const serverArguments = config.get<string[]>('server.arguments', []);

        let languageServerCommandArgs: string[] = ['-m', 'lark_parser_language_server'];

        if (this.useExtensionBundle) {
            extensionLogger.log('Using bundled Lark Parser Language Server from the extension.');
            const entryPointPath = path.join(this.context.extensionPath, 'bundled', 'entrypoint.py');
            languageServerCommandArgs = [entryPointPath];
        }

        return [...languageServerCommandArgs, ...serverArguments];
    }

    async getServerOptions(): Promise<ServerOptions> {
        extensionLogger.log('Getting server options for Lark Parser Language Server...');

        const cwd = await this.getServerWorkingDirectory();

        return {
            command: await this.environment.getInterpreterPath(),
            args: await this.getServerArguments(),
            transport: TransportKind.stdio,
            options: {
                cwd,
                env: { ...process.env }
            }
        };
    }

    async getClientOptions(): Promise<LanguageClientOptions> {
        const config = workspace.getConfiguration('lark');
        const importPaths = config.get<string[]>('grammar.importPaths', []);
        const codeLensReferencesEnabled = config.get<boolean>('codeLens.references.enabled', true);

        return {
            documentSelector: getDocumentSelector(),
            initializationOptions: {
                lark: {
                    grammar: {
                        importPaths
                    },
                    codeLens: {
                        references: {
                            enabled: codeLensReferencesEnabled
                        }
                    }
                }
            },
            synchronize: {
                fileEvents: workspace.createFileSystemWatcher('**/*.lark'),
                configurationSection: 'lark'
            },
            outputChannel: this.outputChannel,
            traceOutputChannel: this.traceOutputChannel,
            middleware: this.middleware
        };
    }

    async getDocumentImports(uri: string): Promise<ILarkImportEntryPayload[]> {
        if (!this.client || !this.isRunning()) {
            return [];
        }

        try {
            const response = await this.client.sendRequest<ILarkImportEntryPayload[]>(
                'lark/documentImports',
                { textDocument: { uri } }
            );
            return Array.isArray(response) ? response : [];
        } catch (error) {
            extensionLogger.debug(
                `Error requesting lark/documentImports for ${uri}: ${(error as Error).message}`
            );
            return [];
        }
    }

    async initialize(): Promise<void> {
        const config = workspace.getConfiguration('lark');

        if (!config.get<boolean>('server.enabled', true)) {
            extensionLogger.log('Lark Parser Language Server is disabled in configuration.');
            this.isInitialized = false;
            this.setRunningState(false);
            return;
        }

        try {
            this.useExtensionBundle = await this.environment.shouldUseBundledPackages();
            const serverOptions = (await this.getServerOptions()) as Executable;

            extensionLogger.log('Server options for Lark Parser Language Server obtained.');
            extensionLogger.log(`Server command: ${serverOptions.command}`);
            extensionLogger.log(`Server arguments: ${serverOptions.args?.join(' ')}`);
            extensionLogger.log(`Server working directory: ${serverOptions.options?.cwd ?? ''}`);

            const clientOptions = await this.getClientOptions();

            this.stateSubscription?.dispose();
            this.client = new LanguageClient(
                'lark-parser-language-server',
                'Lark Parser Language Server',
                serverOptions,
                clientOptions
            );

            this.stateSubscription = this.client.onDidChangeState(({ newState }) => {
                this.setRunningState(newState === State.Running);
            });

            this.isInitialized = true;
        } catch (error) {
            this.client = undefined;
            this.isInitialized = false;
            this.setRunningState(false);
            extensionLogger.error(`Failed to initialize Lark Parser Language Server: ${error}`);
        }
    }

    async start(): Promise<void> {
        if (!this.client || !this.isInitialized) {
            extensionLogger.log('Lark Parser Language Server is not initialized; skipping start.');
            this.isInitialized = false;
            this.setRunningState(false);
            return;
        }

        const activeClient = this.client;
        extensionLogger.log('Starting Lark Parser Language Server...');

        try {
            await window.withProgress(
                {
                    location: ProgressLocation.Window,
                    title: 'Starting Lark Language Server...'
                },
                async () => {
                    await activeClient.start();
                }
            );
            this.setRunningState(activeClient.state === State.Running);
        } catch (error) {
            extensionLogger.error(`Failed to start Lark Parser Language Server: ${error}`);
            this.stateSubscription?.dispose();
            this.stateSubscription = undefined;
            this.client = undefined;
            this.isInitialized = false;
            this.setRunningState(false);
        }
    }

    async stop(): Promise<void> {
        this.stateSubscription?.dispose();
        this.stateSubscription = undefined;

        if (!this.client) {
            extensionLogger.log('Lark Parser Language Server is not running.');
            this.isInitialized = false;
            this.setRunningState(false);
            return;
        }

        const activeClient = this.client;
        this.client = undefined;
        this.isInitialized = false;

        extensionLogger.log('Stopping Lark Parser Language Server...');
        try {
            if (activeClient.state === State.Running || activeClient.state === State.Starting) {
                await activeClient.stop();
            }
        } catch (error) {
            extensionLogger.warn(`Error while stopping Lark Parser Language Server: ${error}`);
        } finally {
            this.setRunningState(false);
        }
    }

    dispose(): void {
        this.stateSubscription?.dispose();
        this.stateSubscription = undefined;
        this._onDidChangeRunningState.dispose();
    }
}
