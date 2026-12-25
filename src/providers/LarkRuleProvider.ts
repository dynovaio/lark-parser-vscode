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

export class LarkRule extends TreeItem {
    public override iconPath: IconPath;
    public override contextValue: string = 'larkRule';

    constructor(
        extensionUri: Uri,
        public override readonly label: string,
        public override readonly collapsibleState: TreeItemCollapsibleState,
        command?: Command
    ) {
        super(label, collapsibleState);
        this.iconPath = {
            light: Uri.joinPath(extensionUri, 'images', '_lark_view_rule_dark.svg'),
            dark: Uri.joinPath(extensionUri, 'images', '_lark_view_rule_light.svg')
        };
        this.command = command;
    }
}

export class LarkRuleProvider extends LarkTreeDataProvider<LarkRule> {
    protected symbolKind: SymbolKind = SymbolKind.Method;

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
        const capturedChildren: LarkRule[] = [];

        for (const symbol of symbols ?? []) {
            if (symbol.kind === this.symbolKind) {
                const range =
                    'selectionRange' in symbol ? symbol.selectionRange : symbol.location.range;

                const command: Command = {
                    title: 'Go to Rule',
                    command: `${languageServerModule}.revealRange`,
                    arguments: [document, range]
                };
                capturedChildren.push(
                    new LarkRule(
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
