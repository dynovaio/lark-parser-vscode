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
        this.iconPath = buildThemedSvgIconPath(
            extensionUri,
            '_lark_view_rule_dark.svg',
            '_lark_view_rule_light.svg'
        );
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
        this.captureSymbolsByKind(
            document,
            symbols,
            this.symbolKind,
            'Go to Rule',
            (name, state, command) => new LarkRule(this.extensionUri, name, state, command)
        );
    }
}
