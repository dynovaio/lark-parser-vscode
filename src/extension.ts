import * as vscode from 'vscode';
import { registerCodegenCommands } from './codegen/pythonCodegen';
import {
    registerOpenImportedGrammarCommand,
    registerRestartCommand,
    registerRevealRangeCommand,
    registerShowLogsCommand,
    registerShowReferencesCommand
} from './commands';
import { registerLarkDebugger } from './debug/LarkDebugConfigurationProvider';
import { registerPopulateViewDisposable, registerSymbolViewsSyncDisposable } from './disposables';
import { LarkClient } from './language-server';
import { extensionLogger, extensionOutputChannel, extensionTraceOutputChannel } from './logger';
import { LarkAliasProvider, LarkAliasTreeElement } from './providers/LarkAliasProvider';
import { LarkFallbackFormattingController } from './providers/LarkFallbackFormattingProvider';
import { LarkImportNode, LarkImportProvider } from './providers/LarkImportProvider';
import {
    ImprovementDismissalStore,
    LarkImprovementItem,
    LarkImprovementProvider
} from './providers/LarkImprovementProvider';
import { LarkRule, LarkRuleProvider } from './providers/LarkRuleProvider';
import { LarkTerminal, LarkTerminalProvider } from './providers/LarkTerminalProvider';
import { PythonEnvironment, PythonExtension, PythonInterpreter } from './python';
import { appendInteractiveCodeActions, registerRefactoringCommands } from './refactoring';
import { getLanguageServerInfo } from './settings';
import { registerLarkTestController } from './testing/LarkTestController';
import { registerWebviewCommands } from './webviews';

let larkClient: LarkClient | undefined;

interface ISymbolViewBundle {
    providers: {
        ruleProvider: LarkRuleProvider;
        terminalProvider: LarkTerminalProvider;
        importProvider: LarkImportProvider;
        aliasProvider: LarkAliasProvider;
        improvementProvider: LarkImprovementProvider;
    };
    dismissalStore: ImprovementDismissalStore;
    disposables: vscode.Disposable[];
}

function createSymbolViewBundle(
    context: vscode.ExtensionContext,
    initialDocument: vscode.TextDocument | undefined
): ISymbolViewBundle {
    const dismissalStore = new ImprovementDismissalStore(context);
    const terminalProvider = new LarkTerminalProvider(context.extensionUri, initialDocument);
    const ruleProvider = new LarkRuleProvider(context.extensionUri, initialDocument);
    const importProvider = new LarkImportProvider(context.extensionUri, initialDocument);
    const aliasProvider = new LarkAliasProvider(context.extensionUri, initialDocument);
    const improvementProvider = new LarkImprovementProvider(context.extensionUri, dismissalStore, initialDocument);
    const disposables = [
        terminalProvider,
        ruleProvider,
        importProvider,
        aliasProvider,
        improvementProvider,
        registerPopulateViewDisposable<LarkTerminal>('lark.terminals', terminalProvider),
        registerPopulateViewDisposable<LarkRule>('lark.rules', ruleProvider),
        registerPopulateViewDisposable<LarkImportNode>('lark.imports', importProvider),
        registerPopulateViewDisposable<LarkAliasTreeElement>('lark.aliases', aliasProvider),
        registerPopulateViewDisposable<LarkImprovementItem>('lark.improvements', improvementProvider)
    ];
    return {
        providers: { ruleProvider, terminalProvider, importProvider, aliasProvider, improvementProvider },
        dismissalStore,
        disposables
    };
}

function createLifecycleRunner() {
    let chain: Promise<void> = Promise.resolve();
    return <T>(task: () => Promise<T>): Promise<T> => {
        const nextTask = chain.then(task, task);
        chain = nextTask.then(() => undefined, () => undefined);
        return nextTask;
    };
}

function registerExtensionCommands(
    context: vscode.ExtensionContext,
    client: LarkClient,
    bundle: ISymbolViewBundle,
    refreshViews: () => Promise<void>,
    reloadServer: (reason: string) => Promise<boolean>
): vscode.Disposable[] {
    const { name: languageServerName, module: languageServerModule } = getLanguageServerInfo();
    const testExplorer = registerLarkTestController(context, languageServerModule, client);
    return [
        registerShowLogsCommand(languageServerModule),
        registerRestartCommand(languageServerModule, languageServerName, () =>
            reloadServer('manual restart command')
        ),
        registerRevealRangeCommand(languageServerModule),
        registerShowReferencesCommand(languageServerModule),
        registerOpenImportedGrammarCommand(languageServerModule),
        ...registerRefactoringCommands(
            languageServerModule,
            client,
            bundle.providers.improvementProvider,
            bundle.dismissalStore,
            refreshViews
        ),
        ...testExplorer.disposables,
        ...registerCodegenCommands(languageServerModule, client),
        ...registerLarkDebugger(context, languageServerModule, client),
        ...registerWebviewCommands(context, languageServerModule, client, (uri) =>
            testExplorer.controller.refreshGrammar(uri)
        )
    ];
}

function createLarkClient(
    context: vscode.ExtensionContext,
    pythonEnvironment: PythonEnvironment,
    bundle: ISymbolViewBundle
): LarkClient {
    const { module: languageServerModule } = getLanguageServerInfo();
    return new LarkClient(
        context,
        pythonEnvironment,
        {
            provideDocumentSymbols: async (document, token, next) => {
                const response = await next(document, token);
                bundle.providers.terminalProvider.captureChildren(document, response ?? []);
                bundle.providers.ruleProvider.captureChildren(document, response ?? []);
                return response;
            },
            provideCodeActions: async (document, range, codeActionContext, token, next) => {
                const response = await next(document, range, codeActionContext, token);
                return appendInteractiveCodeActions(range, codeActionContext, response, languageServerModule);
            }
        },
        extensionOutputChannel,
        extensionTraceOutputChannel,
        bundle.dismissalStore
    );
}

function registerConfigurationWatcher(
    client: LarkClient,
    reloadServer: (reason: string) => Promise<boolean>,
    refreshViews: () => Promise<void>
): vscode.Disposable {
    return vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('lark.server')) {
            void reloadServer('lark.server configuration changed');
        } else if (
            event.affectsConfiguration('lark.grammar.importPaths') ||
            event.affectsConfiguration('lark.analysis') ||
            event.affectsConfiguration('lark.codeLens.improvements.enabled') ||
            event.affectsConfiguration('lark.codeLens.playground.enabled') ||
            event.affectsConfiguration('lark.format')
        ) {
            void client.syncServerConfiguration().then(() => {
                setTimeout(() => void refreshViews(), 150);
            });
        }
    });
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    const { name: languageServerName } = getLanguageServerInfo();
    context.subscriptions.push(extensionOutputChannel, extensionTraceOutputChannel);
    extensionLogger.log(`Activating ${languageServerName} extension...`);

    const pythonEnvironment = new PythonEnvironment(context, new PythonInterpreter(new PythonExtension()));
    const bundle = createSymbolViewBundle(context, vscode.window.activeTextEditor?.document);
    const client = createLarkClient(context, pythonEnvironment, bundle);
    larkClient = client;

    const fallbackFormatter = new LarkFallbackFormattingController(context, pythonEnvironment);
    fallbackFormatter.setActive(true);
    const clientStateDisposable = client.onDidChangeRunningState((r) => fallbackFormatter.setActive(!r));
    const symbolViewsSyncDisposable = registerSymbolViewsSyncDisposable(client, bundle.providers);
    const enqueueLifecycleTask = createLifecycleRunner();

    const reloadServer = (reason: string): Promise<boolean> =>
        enqueueLifecycleTask(async () => {
            extensionLogger.log(`Reloading ${languageServerName} Language Server (${reason})...`);
            await client.stop();
            pythonEnvironment.reset();
            await client.initialize();
            await client.start();
            const running = client.isRunning();
            fallbackFormatter.setActive(!running);
            return running;
        });

    const commandDisposables = registerExtensionCommands(
        context, client, bundle, () => symbolViewsSyncDisposable.refresh(), reloadServer
    );
    const configDisposable = registerConfigurationWatcher(client, reloadServer, () => symbolViewsSyncDisposable.refresh());

    context.subscriptions.push(
        client, fallbackFormatter, clientStateDisposable, ...bundle.disposables,
        symbolViewsSyncDisposable, ...commandDisposables, configDisposable
    );

    const interpDisp = await pythonEnvironment.onDidChangeInterpreter(() => {
        if (!vscode.workspace.getConfiguration('lark').get<string>('server.pythonPath')?.trim()) {
            void reloadServer('active Python interpreter changed');
        }
    });
    if (interpDisp) {
        context.subscriptions.push(interpDisp);
    }
    extensionLogger.log(`Initializing ${languageServerName} Language Server...`);
    await enqueueLifecycleTask(async () => {
        await client.initialize();
        await client.start();
        fallbackFormatter.setActive(!client.isRunning());
    });
    extensionLogger.log(`${languageServerName} extension activated successfully.`);
}

export function deactivate(): Thenable<void> | undefined {
    return larkClient?.stop();
}
