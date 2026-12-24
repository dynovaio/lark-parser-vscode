import * as vscode from 'vscode';
import {
    registerRestartCommand,
    registerRevealRangeCommand,
    registerShowLogsCommand
} from './commands';
import {
    registerClearViewDisposable,
    registerPopulateViewDisposable,
    registerRequestSymbolsDisposable
} from './disposables';
import { LarkClient } from './language-server';
import { extensionLogger, extensionOutputChannel, extensionTraceOutputChannel } from './logger';
import { LarkFallbackFormattingController } from './providers/LarkFallbackFormattingProvider';
import { LarkRule, LarkRuleProvider } from './providers/LarkRuleProvider';
import { LarkTerminal, LarkTerminalProvider } from './providers/LarkTerminalProvider';
import { PythonEnvironment, PythonExtension, PythonInterpreter } from './python';
import { getLanguageServerInfo } from './settings';

let larkClient: LarkClient | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    const { name: languageServerName, module: languageServerModule } = getLanguageServerInfo();

    context.subscriptions.push(extensionOutputChannel);
    context.subscriptions.push(extensionTraceOutputChannel);

    extensionLogger.log(`Activating ${languageServerName} extension...`);

    const pythonExtension = new PythonExtension();
    const pythonInterpreter = new PythonInterpreter(pythonExtension);
    const pythonEnvironment = new PythonEnvironment(context, pythonInterpreter);

    const larkTerminalProvider = new LarkTerminalProvider(
        vscode.window.activeTextEditor?.document!
    );
    const populateTerminalViewDisposable = registerPopulateViewDisposable<LarkTerminal>(
        'lark.terminals',
        larkTerminalProvider
    );
    const clearTerminalViewDisposable =
        registerClearViewDisposable<LarkTerminal>(larkTerminalProvider);

    const larkRuleProvider = new LarkRuleProvider(vscode.window.activeTextEditor?.document!);
    const populateRuleViewDisposable = registerPopulateViewDisposable<LarkRule>(
        'lark.rules',
        larkRuleProvider
    );
    const clearRuleViewDisposable = registerClearViewDisposable<LarkRule>(larkRuleProvider);

    const client = new LarkClient(
        context,
        pythonEnvironment,
        {
            provideDocumentSymbols: async (document, token, next) => {
                const response = await next(document, token);

                larkTerminalProvider.captureChildren(document, response ?? []);
                larkRuleProvider.captureChildren(document, response ?? []);

                return response;
            }
        },
        extensionOutputChannel,
        extensionTraceOutputChannel
    );
    larkClient = client;

    const fallbackFormatter = new LarkFallbackFormattingController(context, pythonEnvironment);
    fallbackFormatter.setActive(true);

    const clientStateDisposable = client.onDidChangeRunningState((isRunning) => {
        fallbackFormatter.setActive(!isRunning);
    });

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

    const documentSymbolsDisposable = registerRequestSymbolsDisposable(client);

    const configurationDisposable = vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('lark.server')) {
            void reloadLanguageServer('lark.server configuration changed');
        }
    });

    context.subscriptions.push(
        client,
        fallbackFormatter,
        clientStateDisposable,
        showLogsCommand,
        restartCommand,
        revealRangeCommand,
        populateTerminalViewDisposable,
        clearTerminalViewDisposable,
        populateRuleViewDisposable,
        clearRuleViewDisposable,
        documentSymbolsDisposable,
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
