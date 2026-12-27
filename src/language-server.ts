import * as fs from 'fs';
import * as path from 'path';
import {
    Disposable,
    Event,
    EventEmitter,
    ExtensionContext,
    OutputChannel,
    ProgressLocation,
    Range,
    window,
    workspace,
    WorkspaceEdit
} from 'vscode';
import {
    DidChangeConfigurationNotification,
    Executable,
    LanguageClient,
    LanguageClientOptions,
    Middleware,
    ServerOptions,
    State,
    TransportKind
} from 'vscode-languageclient/node';
import type {
    ILarkDocumentAliasesOptions,
    ILarkDocumentAliasesResponse,
    ILarkGeneratePythonStubsOptions,
    ILarkGeneratePythonStubsResponse,
    ILarkGenerateSentencesOptions,
    ILarkGenerateSentencesResponse,
    ILarkGenerateStandaloneOptions,
    ILarkGenerateStandaloneResponse
} from './codegen/types';
import { ISerializedRange } from './commands';
import type {
    ILarkDebugSnapshot,
    ILarkDebugStartOptions,
    ILarkDebugStopResponse,
    LarkDebugBreakpoint,
    LarkDebugGranularity
} from './debug/types';
import { extensionLogger } from './logger';
import { ILarkImportEntryPayload } from './providers/LarkImportProvider';
import {
    ILarkImprovementPayload,
    ImprovementDismissalStore
} from './providers/LarkImprovementProvider';
import { PythonEnvironment } from './python';
import { getDocumentSelector } from './utils';
import type {
    ILarkDependencyGraphOptions,
    ILarkDependencyGraphResponse,
    ILarkLalrGraphOptions,
    ILarkLalrGraphResponse,
    ILarkParsePreviewRequest,
    ILarkParsePreviewResponse,
    ILarkRailroadOptions,
    ILarkRailroadResponse
} from './visualization/types';
import { getWorkspaceRoot } from './workspace';

function serializeRange(range: Range | ISerializedRange): ISerializedRange {
    if (range instanceof Range) {
        return {
            start: { line: range.start.line, character: range.start.character },
            end: { line: range.end.line, character: range.end.character }
        };
    }
    return range;
}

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
        private traceOutputChannel: OutputChannel,
        private dismissalStore?: ImprovementDismissalStore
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

    public buildServerSettings(): Record<string, unknown> {
        const config = workspace.getConfiguration('lark');
        return {
            lark: {
                grammar: {
                    importPaths: config.get<string[]>('grammar.importPaths', [])
                },
                codeLens: {
                    references: {
                        enabled: config.get<boolean>('codeLens.references.enabled', true)
                    },
                    improvements: {
                        enabled: config.get<boolean>('codeLens.improvements.enabled', true)
                    },
                    playground: {
                        enabled: config.get<boolean>('codeLens.playground.enabled', true)
                    }
                },
                analysis: {
                    parser: config.get<string>('analysis.parser', 'earley'),
                    startRules: config.get<string[]>('analysis.startRules', ['start']),
                    diagnosticsDebounce: config.get<number>('analysis.diagnosticsDebounce', 100),
                    modelDebounce: config.get<number>('analysis.modelDebounce', 300)
                },
                format: config.get<Record<string, unknown>>('format', {}),
                improvements: {
                    dismissed: this.dismissalStore?.getAll() ?? {}
                }
            }
        };
    }

    async syncServerConfiguration(): Promise<void> {
        if (!this.client || !this.isRunning()) {
            return;
        }
        try {
            await this.client.sendNotification(DidChangeConfigurationNotification.type, {
                settings: this.buildServerSettings()
            });
        } catch (error) {
            extensionLogger.debug(
                `Error sending workspace/didChangeConfiguration: ${(error as Error).message}`
            );
        }
    }

    async getClientOptions(): Promise<LanguageClientOptions> {
        return {
            documentSelector: getDocumentSelector(),
            initializationOptions: this.buildServerSettings(),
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

    async getDocumentImprovements(uri: string): Promise<ILarkImprovementPayload[]> {
        if (!this.client || !this.isRunning()) {
            return [];
        }

        try {
            const response = await this.client.sendRequest<ILarkImprovementPayload[]>(
                'lark/documentImprovements',
                { textDocument: { uri } }
            );
            return Array.isArray(response) ? response : [];
        } catch (error) {
            extensionLogger.debug(
                `Error requesting lark/documentImprovements for ${uri}: ${(error as Error).message}`
            );
            return [];
        }
    }

    async getRailroadModel(
        uri: string,
        options?: ILarkRailroadOptions
    ): Promise<ILarkRailroadResponse | undefined> {
        if (!this.client || !this.isRunning()) {
            return undefined;
        }
        try {
            return await this.client.sendRequest<ILarkRailroadResponse>('lark/railroadModel', {
                textDocument: { uri },
                ruleName: options?.ruleName,
                includeTerminals: options?.includeTerminals ?? true,
                expandTemplates: options?.expandTemplates ?? true,
                includeImported: options?.includeImported ?? false
            });
        } catch (error) {
            extensionLogger.debug(
                `Error requesting lark/railroadModel for ${uri}: ${(error as Error).message}`
            );
            return undefined;
        }
    }

    async getDependencyGraph(
        uri: string,
        options?: ILarkDependencyGraphOptions
    ): Promise<ILarkDependencyGraphResponse | undefined> {
        if (!this.client || !this.isRunning()) {
            return undefined;
        }
        try {
            return await this.client.sendRequest<ILarkDependencyGraphResponse>(
                'lark/dependencyGraph',
                {
                    textDocument: { uri },
                    includeTerminals: options?.includeTerminals ?? true,
                    includeImported: options?.includeImported ?? true
                }
            );
        } catch (error) {
            extensionLogger.debug(
                `Error requesting lark/dependencyGraph for ${uri}: ${(error as Error).message}`
            );
            return undefined;
        }
    }

    async getLalrStateGraph(
        uri: string,
        options?: ILarkLalrGraphOptions
    ): Promise<ILarkLalrGraphResponse | undefined> {
        if (!this.client || !this.isRunning()) {
            return undefined;
        }
        try {
            return await this.client.sendRequest<ILarkLalrGraphResponse>('lark/lalrStateGraph', {
                textDocument: { uri },
                ruleFilter: options?.ruleFilter,
                maxStates: options?.maxStates ?? 250
            });
        } catch (error) {
            extensionLogger.debug(
                `Error requesting lark/lalrStateGraph for ${uri}: ${(error as Error).message}`
            );
            return undefined;
        }
    }

    async getParsePreview(
        uri: string,
        options: ILarkParsePreviewRequest
    ): Promise<ILarkParsePreviewResponse | undefined> {
        if (!this.client || !this.isRunning()) {
            return undefined;
        }
        try {
            return await this.client.sendRequest<ILarkParsePreviewResponse>('lark/parsePreview', {
                textDocument: { uri },
                inputText: options.inputText,
                startRule: options.startRule,
                parser: options.parser ?? 'earley',
                lexer: options.lexer ?? 'auto',
                ambiguity: options.ambiguity ?? 'resolve',
                keepAllTokens: options.keepAllTokens ?? false,
                maybePlaceholders: options.maybePlaceholders ?? false,
                timeoutMs: options.timeoutMs ?? 2000
            });
        } catch (error) {
            extensionLogger.debug(
                `Error requesting lark/parsePreview for ${uri}: ${(error as Error).message}`
            );
            return undefined;
        }
    }

    private async sendCustomRequest<TResponse>(
        method: string,
        params: Record<string, unknown>,
        contextLabel: string
    ): Promise<TResponse | undefined> {
        if (!this.client || !this.isRunning()) {
            return undefined;
        }
        try {
            return await this.client.sendRequest<TResponse>(method, params);
        } catch (error) {
            extensionLogger.debug(
                `Error requesting ${method}${contextLabel ? ` for ${contextLabel}` : ''}: ${(error as Error).message}`
            );
            return undefined;
        }
    }

    async getDocumentAliases(
        uri: string,
        options?: ILarkDocumentAliasesOptions
    ): Promise<ILarkDocumentAliasesResponse | undefined> {
        return this.sendCustomRequest<ILarkDocumentAliasesResponse>(
            'lark/documentAliases',
            {
                textDocument: { uri },
                includeImported: options?.includeImported ?? true,
                keepAllTokens: options?.keepAllTokens ?? false
            },
            uri
        );
    }

    async generatePythonStubs(
        uri: string,
        options?: ILarkGeneratePythonStubsOptions
    ): Promise<ILarkGeneratePythonStubsResponse | undefined> {
        return this.sendCustomRequest<ILarkGeneratePythonStubsResponse>(
            'lark/generatePythonStubs',
            {
                textDocument: { uri },
                style: options?.style ?? 'transformer',
                className: options?.className,
                includeImported: options?.includeImported ?? true,
                keepAllTokens: options?.keepAllTokens ?? false,
                includeDocstrings: options?.includeDocstrings ?? true
            },
            uri
        );
    }

    async generateStandalone(
        uri: string,
        options?: ILarkGenerateStandaloneOptions
    ): Promise<ILarkGenerateStandaloneResponse | undefined> {
        return this.sendCustomRequest<ILarkGenerateStandaloneResponse>(
            'lark/generateStandalone',
            {
                textDocument: { uri },
                format: options?.format ?? 'python',
                startRules: options?.startRules,
                lexer: options?.lexer ?? 'contextual',
                compress: options?.compress ?? false,
                keepAllTokens: options?.keepAllTokens ?? false,
                maybePlaceholders: options?.maybePlaceholders ?? false
            },
            uri
        );
    }

    async generateSentences(
        uri: string,
        options?: ILarkGenerateSentencesOptions
    ): Promise<ILarkGenerateSentencesResponse | undefined> {
        return this.sendCustomRequest<ILarkGenerateSentencesResponse>(
            'lark/generateSentences',
            {
                textDocument: { uri },
                startRule: options?.startRule,
                count: options?.count ?? 10,
                maxDepth: options?.maxDepth ?? 15,
                maxRepeat: options?.maxRepeat ?? 3,
                convergenceFactor: options?.convergenceFactor ?? 0.6,
                seed: options?.seed,
                joinWith: options?.joinWith,
                asciiOnly: options?.asciiOnly ?? true,
                verifyParse: options?.verifyParse ?? true,
                includeInvalid: options?.includeInvalid ?? false
            },
            uri
        );
    }

    async debugStart(
        uri: string,
        options: ILarkDebugStartOptions
    ): Promise<ILarkDebugSnapshot | undefined> {
        return this.sendCustomRequest<ILarkDebugSnapshot>(
            'lark/debug/start',
            {
                textDocument: { uri },
                input: options.input,
                startRule: options.startRule,
                parser: options.parser ?? 'lalr',
                lexer: options.lexer ?? 'contextual',
                keepAllTokens: options.keepAllTokens ?? false,
                breakpoints: options.breakpoints
            },
            uri
        );
    }

    async debugStep(
        sessionId: string,
        granularity: LarkDebugGranularity,
        breakpoints?: LarkDebugBreakpoint[]
    ): Promise<ILarkDebugSnapshot | undefined> {
        return this.sendCustomRequest<ILarkDebugSnapshot>(
            'lark/debug/step',
            {
                sessionId,
                granularity,
                breakpoints
            },
            sessionId
        );
    }

    async debugState(
        sessionId: string,
        breakpoints?: LarkDebugBreakpoint[]
    ): Promise<ILarkDebugSnapshot | undefined> {
        return this.sendCustomRequest<ILarkDebugSnapshot>(
            'lark/debug/state',
            {
                sessionId,
                breakpoints
            },
            sessionId
        );
    }

    async debugStop(sessionId: string): Promise<ILarkDebugStopResponse | undefined> {
        return this.sendCustomRequest<ILarkDebugStopResponse>(
            'lark/debug/stop',
            { sessionId },
            sessionId
        );
    }

    async getRefactoringEdits(
        uri: string,
        action: string,
        range: Range | ISerializedRange,
        options?: Record<string, unknown>
    ): Promise<WorkspaceEdit | undefined> {
        if (!this.client || !this.isRunning()) {
            return undefined;
        }

        try {
            const rawEdit = await this.client.sendRequest<unknown>('lark/refactoringEdits', {
                textDocument: { uri },
                action,
                range: serializeRange(range),
                options: options ?? {}
            });
            if (!rawEdit) {
                return undefined;
            }
            return await this.client.protocol2CodeConverter.asWorkspaceEdit(
                rawEdit as Parameters<
                    typeof this.client.protocol2CodeConverter.asWorkspaceEdit
                >[0]
            );
        } catch (error) {
            extensionLogger.error(
                `Error requesting lark/refactoringEdits (${action}) for ${uri}: ${(error as Error).message}`
            );
            return undefined;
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
