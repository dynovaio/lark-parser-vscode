import {
    Command,
    DocumentSymbol,
    IconPath,
    SymbolInformation,
    SymbolKind,
    TextDocument,
    TreeItem,
    TreeItemCollapsibleState,
    Uri,
    window
} from 'vscode';
import { getLanguageInfo, getLanguageServerInfo } from '../settings';
import { LarkTreeDataProvider } from './LarkTreeDataProvider';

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
        this.iconPath = {
            light: Uri.joinPath(extensionUri, 'images', '_lark_view_terminal_dark.svg'),
            dark: Uri.joinPath(extensionUri, 'images', '_lark_view_terminal_light.svg')
        };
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
        const capturedChildren: LarkTerminal[] = [];

        for (const symbol of symbols ?? []) {
            if (symbol.kind === this.symbolKind) {
                const range =
                    'selectionRange' in symbol ? symbol.selectionRange : symbol.location.range;

                const command: Command = {
                    title: 'Go to Terminal',
                    command: `${languageServerModule}.revealRange`,
                    arguments: [document, range]
                };
                capturedChildren.push(
                    new LarkTerminal(
                        this.extensionUri,
                        symbol.name,
                        TreeItemCollapsibleState.None,
                        command
                    )
                );
            }
        }

        this.document = document;
        this.setChildren(capturedChildren);
    }
}
