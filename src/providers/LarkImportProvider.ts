import * as path from 'path';
import {
    Command,
    Disposable,
    Event,
    EventEmitter,
    IconPath,
    ProviderResult,
    TextDocument,
    TreeDataProvider,
    TreeItem,
    TreeItemCollapsibleState,
    Uri,
    window
} from 'vscode';
import { ISerializedRange, toVsCodeUri } from '../commands';
import { getLanguageInfo, getLanguageServerInfo } from '../settings';

export interface ILarkImportedSymbolPayload {
    name: string;
    alias: string | null;
    kind: 'rule' | 'terminal';
    selectionRange: ISerializedRange;
    targetUri: string | null;
    targetRange: ISerializedRange | null;
}

export interface ILarkImportEntryPayload {
    path: string;
    resolvedUri: string | null;
    isStdlib: boolean;
    isRelative: boolean;
    range: ISerializedRange;
    symbols: ILarkImportedSymbolPayload[];
}

export class LarkImportSymbolItem extends TreeItem {
    public override iconPath: IconPath;
    public override contextValue: string = 'larkImportSymbol';

    constructor(
        extensionUri: Uri,
        symbolPayload: ILarkImportedSymbolPayload,
        command?: Command
    ) {
        const displayLabel = symbolPayload.alias
            ? `${symbolPayload.name} -> ${symbolPayload.alias}`
            : symbolPayload.name;
        super(displayLabel, TreeItemCollapsibleState.None);

        const isRule = symbolPayload.kind === 'rule';
        this.iconPath = {
            light: Uri.joinPath(
                extensionUri,
                'images',
                isRule ? '_lark_view_rule_dark.svg' : '_lark_view_terminal_dark.svg'
            ),
            dark: Uri.joinPath(
                extensionUri,
                'images',
                isRule ? '_lark_view_rule_light.svg' : '_lark_view_terminal_light.svg'
            )
        };
        this.description = symbolPayload.kind;
        this.tooltip = symbolPayload.targetUri
            ? `${displayLabel} (${symbolPayload.kind})`
            : `${displayLabel} (${symbolPayload.kind}, unresolved)`;
        this.command = command;
    }
}

export class LarkImportModuleItem extends TreeItem {
    public override iconPath: IconPath;
    public override contextValue: string = 'larkImportModule';

    constructor(
        extensionUri: Uri,
        public readonly modulePath: string,
        public readonly symbols: LarkImportSymbolItem[],
        options: {
            resolvedUri: string | null;
            isStdlib: boolean;
            command?: Command;
        }
    ) {
        super(
            modulePath,
            symbols.length > 0
                ? TreeItemCollapsibleState.Expanded
                : TreeItemCollapsibleState.None
        );

        this.iconPath = {
            light: Uri.joinPath(extensionUri, 'images', '_lark_view_import_dark.svg'),
            dark: Uri.joinPath(extensionUri, 'images', '_lark_view_import_light.svg')
        };

        if (options.isStdlib) {
            this.description = 'stdlib';
        } else if (options.resolvedUri) {
            this.description = path.basename(toVsCodeUri(options.resolvedUri).fsPath);
        } else {
            this.description = 'unresolved';
        }

        this.tooltip = options.resolvedUri
            ? `${modulePath} (${toVsCodeUri(options.resolvedUri).fsPath})`
            : `${modulePath} (unresolved)`;
        this.command = options.command;
    }
}

export type LarkImportNode = LarkImportModuleItem | LarkImportSymbolItem;

export class LarkImportProvider implements TreeDataProvider<LarkImportNode>, Disposable {
    private modules: LarkImportModuleItem[] = [];
    private readonly _onDidChangeTreeData = new EventEmitter<LarkImportNode | undefined | void>();
    public readonly onDidChangeTreeData: Event<LarkImportNode | undefined | void> =
        this._onDidChangeTreeData.event;

    constructor(
        private readonly extensionUri: Uri,
        protected document?: TextDocument
    ) {}

    refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element: LarkImportNode): TreeItem {
        return element;
    }

    getChildren(element?: LarkImportNode): ProviderResult<LarkImportNode[]> {
        if (!element) {
            return this.modules;
        }
        if (element instanceof LarkImportModuleItem) {
            return element.symbols;
        }
        return [];
    }

    clear(): void {
        this.document = undefined;
        if (this.modules.length > 0) {
            this.modules = [];
            this.refresh();
        }
    }

    clearChildren(document?: TextDocument): void {
        const { id: languageId } = getLanguageInfo();
        if (!document || document.languageId !== languageId) {
            this.clear();
        }
    }

    captureImports(document: TextDocument, entries: ILarkImportEntryPayload[]): void {
        const activeDocument = window.activeTextEditor?.document;
        if (activeDocument && activeDocument.uri.toString() !== document.uri.toString()) {
            return;
        }

        const { id: languageId } = getLanguageInfo();
        if (document.languageId !== languageId) {
            this.clear();
            return;
        }

        const { module: languageServerModule } = getLanguageServerInfo();

        interface IGroupedImport {
            path: string;
            resolvedUri: string | null;
            isStdlib: boolean;
            firstRange: ISerializedRange;
            symbols: LarkImportSymbolItem[];
        }

        const grouped = new Map<string, IGroupedImport>();

        for (const entry of entries ?? []) {
            const key = `${entry.path}::${entry.resolvedUri ?? ''}`;
            let bucket = grouped.get(key);
            if (!bucket) {
                bucket = {
                    path: entry.path,
                    resolvedUri: entry.resolvedUri,
                    isStdlib: entry.isStdlib,
                    firstRange: entry.range,
                    symbols: []
                };
                grouped.set(key, bucket);
            }

            for (const sym of entry.symbols ?? []) {
                const symCommand: Command = sym.targetUri
                    ? {
                          title: 'Open Imported Symbol',
                          command: `${languageServerModule}.openImportedGrammar`,
                          arguments: [sym.targetUri, sym.targetRange ?? undefined]
                      }
                    : {
                          title: 'Reveal Imported Symbol',
                          command: `${languageServerModule}.revealRange`,
                          arguments: [document, sym.selectionRange]
                      };

                bucket.symbols.push(new LarkImportSymbolItem(this.extensionUri, sym, symCommand));
            }
        }

        const builtModules: LarkImportModuleItem[] = [];
        for (const group of grouped.values()) {
            const moduleCommand: Command = group.resolvedUri
                ? {
                      title: 'Open Imported Grammar',
                      command: `${languageServerModule}.openImportedGrammar`,
                      arguments: [group.resolvedUri]
                  }
                : {
                      title: 'Reveal Import Directive',
                      command: `${languageServerModule}.revealRange`,
                      arguments: [document, group.firstRange]
                  };

            builtModules.push(
                new LarkImportModuleItem(this.extensionUri, group.path, group.symbols, {
                    resolvedUri: group.resolvedUri,
                    isStdlib: group.isStdlib,
                    command: moduleCommand
                })
            );
        }

        this.document = document;
        this.modules = builtModules;
        this.refresh();
    }

    dispose(): void {
        this._onDidChangeTreeData.dispose();
    }
}
