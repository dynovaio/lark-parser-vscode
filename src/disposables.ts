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
import { LarkAliasProvider } from './providers/LarkAliasProvider';
import { LarkImportProvider } from './providers/LarkImportProvider';
import { LarkImprovementProvider } from './providers/LarkImprovementProvider';
import { LarkRuleProvider } from './providers/LarkRuleProvider';
import { LarkTerminalProvider } from './providers/LarkTerminalProvider';
import { getLanguageInfo } from './settings';

const MIN_SYMBOL_REFRESH_DEBOUNCE_MS = 250;
const MODEL_DEBOUNCE_SAFETY_MARGIN_MS = 80;

function getRefreshDebounceMs(): number {
    const modelDebounceMs = workspace
        .getConfiguration('lark')
        .get<number>('analysis.modelDebounce', 300);
    return Math.max(MIN_SYMBOL_REFRESH_DEBOUNCE_MS, modelDebounceMs + MODEL_DEBOUNCE_SAFETY_MARGIN_MS);
}

export interface ISymbolViewsSyncController extends Disposable {
    refresh(): Promise<void>;
}

export function registerPopulateViewDisposable<T extends TreeItem>(
    viewId: string,
    dataProvider: TreeDataProvider<T>
): Disposable {
    return window.registerTreeDataProvider<T>(viewId, dataProvider);
}

export interface ISymbolViewProviders {
    ruleProvider: LarkRuleProvider;
    terminalProvider: LarkTerminalProvider;
    importProvider: LarkImportProvider;
    improvementProvider: LarkImprovementProvider;
    aliasProvider?: LarkAliasProvider;
}

export function registerSymbolViewsSyncDisposable(
    client: LarkClient,
    providers: ISymbolViewProviders
): ISymbolViewsSyncController {
    const {
        ruleProvider,
        terminalProvider,
        importProvider,
        improvementProvider,
        aliasProvider
    } = providers;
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
        improvementProvider.clear();
        aliasProvider?.clear();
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
            const [symbols, imports, improvements, aliases] = await Promise.all([
                commands.executeCommand<(DocumentSymbol | SymbolInformation)[] | undefined>(
                    'vscode.executeDocumentSymbolProvider',
                    targetDoc.uri
                ),
                client.getDocumentImports(targetUriStr),
                client.getDocumentImprovements(targetUriStr),
                aliasProvider ? client.getDocumentAliases(targetUriStr) : Promise.resolve(undefined)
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
            improvementProvider.captureImprovements(targetDoc, improvements);
            aliasProvider?.captureAliases(targetDoc, aliases?.nodes ?? []);
        } catch (error) {
            extensionLogger.debug(
                `Error refreshing document symbols, imports, and improvements for tree views: ${(error as Error).message}`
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
        }, getRefreshDebounceMs());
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
