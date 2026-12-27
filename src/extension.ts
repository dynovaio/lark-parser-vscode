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

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    const { name: languageServerName, module: languageServerModule } = getLanguageServerInfo();

    context.subscriptions.push(extensionOutputChannel);
    context.subscriptions.push(extensionTraceOutputChannel);

    extensionLogger.log(`Activating ${languageServerName} extension...`);

    const pythonExtension = new PythonExtension();
    const pythonInterpreter = new PythonInterpreter(pythonExtension);
    const pythonEnvironment = new PythonEnvironment(context, pythonInterpreter);

    const initialDocument = vscode.window.activeTextEditor?.document;

    const larkTerminalProvider = new LarkTerminalProvider(context.extensionUri, initialDocument);
    const populateTerminalViewDisposable = registerPopulateViewDisposable<LarkTerminal>(
        'lark.terminals',
        larkTerminalProvider
    );

    const larkRuleProvider = new LarkRuleProvider(context.extensionUri, initialDocument);
    const populateRuleViewDisposable = registerPopulateViewDisposable<LarkRule>(
        'lark.rules',
        larkRuleProvider
    );

    const larkImportProvider = new LarkImportProvider(context.extensionUri, initialDocument);
    const populateImportViewDisposable = registerPopulateViewDisposable<LarkImportNode>(
        'lark.imports',
        larkImportProvider
    );

    const larkAliasProvider = new LarkAliasProvider(context.extensionUri, initialDocument);
    const populateAliasViewDisposable = registerPopulateViewDisposable<LarkAliasTreeElement>(
        'lark.aliases',
        larkAliasProvider
    );

    const dismissalStore = new ImprovementDismissalStore(context);
    const larkImprovementProvider = new LarkImprovementProvider(
        context.extensionUri,
        dismissalStore,
        initialDocument
    );
    const populateImprovementViewDisposable = registerPopulateViewDisposable<LarkImprovementItem>(
        'lark.improvements',
        larkImprovementProvider
    );

    const client = new LarkClient(
        context,
        pythonEnvironment,
        {
            provideDocumentSymbols: async (document, token, next) => {
                const response = await next(document, token);

                larkTerminalProvider.captureChildren(document, response ?? []);
                larkRuleProvider.captureChildren(document, response ?? []);

                return response;
            },
            provideCodeActions: async (document, range, codeActionContext, token, next) => {
                const response = await next(document, range, codeActionContext, token);
                return appendInteractiveCodeActions(
                    range,
                    codeActionContext,
                    response,
                    languageServerModule
                );
            }
        },
        extensionOutputChannel,
        extensionTraceOutputChannel,
        dismissalStore
    );
    larkClient = client;

    const fallbackFormatter = new LarkFallbackFormattingController(context, pythonEnvironment);
    fallbackFormatter.setActive(true);

    const clientStateDisposable = client.onDidChangeRunningState((isRunning) => {
        fallbackFormatter.setActive(!isRunning);
    });

    const symbolViewsSyncDisposable = registerSymbolViewsSyncDisposable(
        client,
        larkRuleProvider,
        larkTerminalProvider,
        larkImportProvider,
        larkImprovementProvider,
        larkAliasProvider
    );

    let lifecycleChain: Promise<void> = Promise.resolve();
    const enqueueLifecycleTask = <T>(task: () => Promise<T>): Promise<T> => {
        const nextTask = lifecycleChain.then(task, task);
        lifecycleChain = nextTask.then(
            () => undefined,
            () => undefined
        );
        return nextTask;
    };

    const reloadLanguageServer = (reason: string): Promise<boolean> => {
        return enqueueLifecycleTask(async () => {
            extensionLogger.log(`Reloading ${languageServerName} Language Server (${reason})...`);
            await client.stop();
            pythonEnvironment.reset();
            await client.initialize();
            await client.start();
            const running = client.isRunning();
            fallbackFormatter.setActive(!running);
            return running;
        });
    };

    const showLogsCommand = registerShowLogsCommand(languageServerModule);
    const restartCommand = registerRestartCommand(languageServerModule, languageServerName, () =>
        reloadLanguageServer('manual restart command')
    );
    const revealRangeCommand = registerRevealRangeCommand(languageServerModule);
    const showReferencesCommand = registerShowReferencesCommand(languageServerModule);
    const openImportedGrammarCommand = registerOpenImportedGrammarCommand(languageServerModule);
    const refactoringCommands = registerRefactoringCommands(
        languageServerModule,
        client,
        larkImprovementProvider,
        dismissalStore,
        () => symbolViewsSyncDisposable.refresh()
    );
    const testExplorer = registerLarkTestController(context, languageServerModule, client);
    const codegenCommands = registerCodegenCommands(languageServerModule, client);
    const debuggerDisposables = registerLarkDebugger(context, languageServerModule, client);
    const webviewCommands = registerWebviewCommands(
        context,
        languageServerModule,
        client,
        (uri) => testExplorer.controller.refreshGrammar(uri)
    );

    const configurationDisposable = vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('lark.server')) {
            void reloadLanguageServer('lark.server configuration changed');
        } else if (
            event.affectsConfiguration('lark.grammar.importPaths') ||
            event.affectsConfiguration('lark.analysis') ||
            event.affectsConfiguration('lark.codeLens.improvements.enabled') ||
            event.affectsConfiguration('lark.codeLens.playground.enabled') ||
            event.affectsConfiguration('lark.format')
        ) {
            void client.syncServerConfiguration().then(() => {
                setTimeout(() => {
                    void symbolViewsSyncDisposable.refresh();
                }, 150);
            });
        }
    });

    context.subscriptions.push(
        client,
        fallbackFormatter,
        clientStateDisposable,
        larkTerminalProvider,
        larkRuleProvider,
        larkImportProvider,
        larkAliasProvider,
        larkImprovementProvider,
        populateTerminalViewDisposable,
        populateRuleViewDisposable,
        populateImportViewDisposable,
        populateAliasViewDisposable,
        populateImprovementViewDisposable,
        symbolViewsSyncDisposable,
        showLogsCommand,
        restartCommand,
        revealRangeCommand,
        showReferencesCommand,
        openImportedGrammarCommand,
        ...refactoringCommands,
        ...testExplorer.disposables,
        ...codegenCommands,
        ...debuggerDisposables,
        ...webviewCommands,
        configurationDisposable
    );

    const interpreterChangeDisposable = await pythonEnvironment.onDidChangeInterpreter(() => {
        const customPythonPath = vscode.workspace
            .getConfiguration('lark')
            .get<string>('server.pythonPath')
            ?.trim();
        if (!customPythonPath) {
            void reloadLanguageServer('active Python interpreter changed');
        }
    });
    if (interpreterChangeDisposable) {
        context.subscriptions.push(interpreterChangeDisposable);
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
