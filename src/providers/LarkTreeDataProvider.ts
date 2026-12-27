import {
    Command,
    Disposable,
    DocumentSymbol,
    Event,
    EventEmitter,
    IconPath,
    ProviderResult,
    SymbolInformation,
    SymbolKind,
    TextDocument,
    TreeDataProvider,
    TreeItem,
    TreeItemCollapsibleState,
    Uri,
    window
} from 'vscode';
import { getLanguageInfo, getLanguageServerInfo } from '../settings';

export function buildThemedSvgIconPath(
    extensionUri: Uri,
    darkAssetName: string,
    lightAssetName: string
): IconPath {
    return {
        light: Uri.joinPath(extensionUri, 'images', darkAssetName),
        dark: Uri.joinPath(extensionUri, 'images', lightAssetName)
    };
}

export function shouldCaptureActiveLarkDocument(
    document: TextDocument,
    clear: () => void
): boolean {
    const activeDocument = window.activeTextEditor?.document;
    if (activeDocument && activeDocument.uri.toString() !== document.uri.toString()) {
        return false;
    }
    const { id: languageId } = getLanguageInfo();
    if (document.languageId !== languageId) {
        clear();
        return false;
    }
    return true;
}

export abstract class LarkTreeDataProvider<T extends TreeItem>
    implements TreeDataProvider<T>, Disposable
{
    protected children: T[] = [];

    private readonly _onDidChangeTreeData = new EventEmitter<T | undefined | void>();
    readonly onDidChangeTreeData: Event<T | undefined | void> = this._onDidChangeTreeData.event;

    constructor(protected document?: TextDocument) {}

    refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element: T): TreeItem {
        return element;
    }

    getChildren(element?: T): ProviderResult<T[]> {
        if (element) {
            return [];
        }

        return this.children;
    }

    setChildren(children: T[]): void {
        this.children = children;
        this.refresh();
    }

    clear(): void {
        this.document = undefined;
        if (this.children.length > 0) {
            this.setChildren([]);
        }
    }

    clearChildren(document?: TextDocument): void {
        const { id: languageId } = getLanguageInfo();

        if (!document || document.languageId !== languageId) {
            this.clear();
        }
    }

    dispose(): void {
        this._onDidChangeTreeData.dispose();
    }

    protected captureSymbolsByKind(
        document: TextDocument,
        symbols: SymbolInformation[] | DocumentSymbol[],
        targetKind: SymbolKind,
        commandTitle: string,
        createItem: (name: string, state: TreeItemCollapsibleState, command: Command) => T
    ): void {
        if (!shouldCaptureActiveLarkDocument(document, () => this.clear())) {
            return;
        }

        const { module: languageServerModule } = getLanguageServerInfo();
        const capturedChildren: T[] = [];

        for (const symbol of symbols ?? []) {
            if (symbol.kind === targetKind) {
                const range =
                    'selectionRange' in symbol ? symbol.selectionRange : symbol.location.range;

                const command: Command = {
                    title: commandTitle,
                    command: `${languageServerModule}.revealRange`,
                    arguments: [document, range]
                };
                capturedChildren.push(
                    createItem(symbol.name, TreeItemCollapsibleState.None, command)
                );
            }
        }

        this.document = document;
        this.setChildren(capturedChildren);
    }

    abstract captureChildren(
        document: TextDocument,
        symbols: SymbolInformation[] | DocumentSymbol[]
    ): void;
}
