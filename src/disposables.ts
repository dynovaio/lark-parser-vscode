import {
    commands,
    Disposable,
    DocumentSymbol,
    SymbolInformation,
    TreeDataProvider,
    TreeItem,
    window,
    workspace
} from 'vscode';
import { LarkClient } from './language-server';
import { extensionLogger } from './logger';
import { LarkImportProvider } from './providers/LarkImportProvider';
import { LarkRuleProvider } from './providers/LarkRuleProvider';
import { LarkTerminalProvider } from './providers/LarkTerminalProvider';
import { getLanguageInfo } from './settings';

const SYMBOL_REFRESH_DEBOUNCE_MS = 250;

export interface ISymbolViewsSyncController extends Disposable {
    refresh(): Promise<void>;
}

export function registerPopulateViewDisposable<T extends TreeItem>(
    viewId: string,
    dataProvider: TreeDataProvider<T>
): Disposable {
    return window.registerTreeDataProvider<T>(viewId, dataProvider);
}

export function registerSymbolViewsSyncDisposable(
    client: LarkClient,
    ruleProvider: LarkRuleProvider,
    terminalProvider: LarkTerminalProvider,
    importProvider: LarkImportProvider
): ISymbolViewsSyncController {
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
        importProvider.clear();
    };

    const refreshActiveEditorSymbols = async (): Promise<void> => {
        const editor = window.activeTextEditor;
        const { id: languageId } = getLanguageInfo();

        if (!editor || editor.document.languageId !== languageId || !client.isRunning()) {
            clearAllViews();
            return;
        }

        const targetDoc = editor.document;
        const targetUriStr = targetDoc.uri.toString();

        try {
            const [symbols, imports] = await Promise.all([
                commands.executeCommand<(DocumentSymbol | SymbolInformation)[] | undefined>(
                    'vscode.executeDocumentSymbolProvider',
                    targetDoc.uri
                ),
                client.getDocumentImports(targetUriStr)
            ]);

            if (
                !client.isRunning() ||
                window.activeTextEditor?.document.uri.toString() !== targetUriStr
            ) {
                return;
            }

            const resolvedSymbols = (symbols ?? []) as DocumentSymbol[];
            ruleProvider.captureChildren(targetDoc, resolvedSymbols);
            terminalProvider.captureChildren(targetDoc, resolvedSymbols);
            importProvider.captureImports(targetDoc, imports);
        } catch (error) {
            extensionLogger.debug(
                `Error refreshing document symbols and imports for tree views: ${(error as Error).message}`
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

    const baseDisposable = new Disposable(() => {
        clearDebounce();
        activeEditorDisposable.dispose();
        textChangeDisposable.dispose();
        runningStateDisposable.dispose();
    });

    return {
        dispose: () => baseDisposable.dispose(),
        refresh: () => refreshActiveEditorSymbols()
    };
}
