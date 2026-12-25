import {
    commands,
    Disposable,
    DocumentSymbol,
    SymbolInformation,
    TreeItem,
    window,
    workspace
} from 'vscode';
import { LarkClient } from './language-server';
import { extensionLogger } from './logger';
import { LarkRuleProvider } from './providers/LarkRuleProvider';
import { LarkTerminalProvider } from './providers/LarkTerminalProvider';
import { LarkTreeDataProvider } from './providers/LarkTreeDataProvider';
import { getLanguageInfo } from './settings';

const SYMBOL_REFRESH_DEBOUNCE_MS = 250;

export function registerPopulateViewDisposable<T extends TreeItem>(
    viewId: string,
    dataProvider: LarkTreeDataProvider<T>
): Disposable {
    return window.registerTreeDataProvider<T>(viewId, dataProvider);
}

export function registerSymbolViewsSyncDisposable(
    client: LarkClient,
    ruleProvider: LarkRuleProvider,
    terminalProvider: LarkTerminalProvider
): Disposable {
    let debounceTimer: NodeJS.Timeout | undefined;

    const clearDebounce = (): void => {
        if (debounceTimer) {
            clearTimeout(debounceTimer);
            debounceTimer = undefined;
        }
    };

    const clearAllViews = (): void => {
        ruleProvider.clear();
        terminalProvider.clear();
    };

    const refreshActiveEditorSymbols = async (): Promise<void> => {
        const editor = window.activeTextEditor;
        const { id: languageId } = getLanguageInfo();

        if (!editor || editor.document.languageId !== languageId || !client.isRunning()) {
            clearAllViews();
            return;
        }

        const targetDoc = editor.document;
        try {
            const symbols = await commands.executeCommand<
                (DocumentSymbol | SymbolInformation)[] | undefined
            >('vscode.executeDocumentSymbolProvider', targetDoc.uri);

            if (
                !client.isRunning() ||
                window.activeTextEditor?.document.uri.toString() !== targetDoc.uri.toString()
            ) {
                return;
            }

            const resolvedSymbols = (symbols ?? []) as DocumentSymbol[];
            ruleProvider.captureChildren(targetDoc, resolvedSymbols);
            terminalProvider.captureChildren(targetDoc, resolvedSymbols);
        } catch (error) {
            extensionLogger.debug(
                `Error refreshing document symbols for tree views: ${(error as Error).message}`
            );
        }
    };

    const activeEditorDisposable = window.onDidChangeActiveTextEditor(() => {
        clearDebounce();
        void refreshActiveEditorSymbols();
    });

    const textChangeDisposable = workspace.onDidChangeTextDocument((event) => {
        const activeDoc = window.activeTextEditor?.document;
        const { id: languageId } = getLanguageInfo();

        if (
            !activeDoc ||
            activeDoc.languageId !== languageId ||
            event.document.uri.toString() !== activeDoc.uri.toString() ||
            !client.isRunning()
        ) {
            return;
        }

        clearDebounce();
        debounceTimer = setTimeout(() => {
            debounceTimer = undefined;
            void refreshActiveEditorSymbols();
        }, SYMBOL_REFRESH_DEBOUNCE_MS);
    });

    const runningStateDisposable = client.onDidChangeRunningState((isRunning) => {
        clearDebounce();
        if (isRunning) {
            void refreshActiveEditorSymbols();
        } else {
            clearAllViews();
        }
    });

    return new Disposable(() => {
        clearDebounce();
        activeEditorDisposable.dispose();
        textChangeDisposable.dispose();
        runningStateDisposable.dispose();
    });
}
