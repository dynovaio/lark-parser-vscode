import {
    Disposable,
    DocumentSymbol,
    Event,
    EventEmitter,
    ProviderResult,
    SymbolInformation,
    TextDocument,
    TreeDataProvider,
    TreeItem
} from 'vscode';
import { getLanguageInfo } from '../settings';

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

    abstract captureChildren(
        document: TextDocument,
        symbols: SymbolInformation[] | DocumentSymbol[]
    ): void;
}
