import {
    Command,
    DocumentSymbol,
    IconPath,
    SymbolInformation,
    SymbolKind,
    TextDocument,
    TreeItem,
    TreeItemCollapsibleState,
    Uri
} from 'vscode';
import { buildThemedSvgIconPath, LarkTreeDataProvider } from './LarkTreeDataProvider';

export class LarkTerminal extends TreeItem {
    public override iconPath: IconPath;
    public override contextValue: string = 'larkTerminal';

    constructor(
        extensionUri: Uri,
        public override readonly label: string,
        public override readonly collapsibleState: TreeItemCollapsibleState,
        command?: Command
    ) {
        super(label, collapsibleState);
        this.iconPath = buildThemedSvgIconPath(
            extensionUri,
            '_lark_view_terminal_dark.svg',
            '_lark_view_terminal_light.svg'
        );
        this.command = command;
    }
}

export class LarkTerminalProvider extends LarkTreeDataProvider<LarkTerminal> {
    protected symbolKind: SymbolKind = SymbolKind.Constant;

    constructor(
        private readonly extensionUri: Uri,
        document?: TextDocument
    ) {
        super(document);
    }

    captureChildren(document: TextDocument, symbols: SymbolInformation[] | DocumentSymbol[]): void {
        this.captureSymbolsByKind(
            document,
            symbols,
            this.symbolKind,
            'Go to Terminal',
            (name, state, command) => new LarkTerminal(this.extensionUri, name, state, command)
        );
    }
}
