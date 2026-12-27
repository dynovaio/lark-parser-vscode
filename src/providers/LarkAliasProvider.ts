import * as path from 'path';
import {
    Command,
    Disposable,
    Event,
    EventEmitter,
    IconPath,
    ProviderResult,
    TextDocument,
    ThemeIcon,
    TreeDataProvider,
    TreeItem,
    TreeItemCollapsibleState,
    Uri
} from 'vscode';
import type { ILarkAliasNode, ILarkAliasProducer } from '../codegen/types';
import { toVsCodeUri } from '../commands';
import { getLanguageInfo, getLanguageServerInfo } from '../settings';
import {
    buildThemedSvgIconPath,
    shouldCaptureActiveLarkDocument
} from './LarkTreeDataProvider';

function formatNodeDescription(node: ILarkAliasNode): string {
    if (!node.isEmitted) {
        return 'inlined';
    }
    const hint = node.signatureHint ? ` · ${node.signatureHint}` : '';
    const branchSuffix =
        node.hasMultipleProducers && node.producers.length > 1
            ? ` · ${node.producers.length} branches`
            : '';
    if (node.kind === 'alias') {
        return `-> alias${hint}${branchSuffix}`;
    }
    if (node.inlining === 'conditional') {
        return `?rule${hint}${branchSuffix}`;
    }
    return `rule${hint}${branchSuffix}`;
}

function buildProducerCommand(
    languageServerModule: string,
    document: TextDocument,
    producer: ILarkAliasProducer
): Command {
    const isExternal = producer.sourceUri && producer.sourceUri !== document.uri.toString();
    if (isExternal) {
        return {
            title: 'Open Producer Rule',
            command: `${languageServerModule}.openImportedGrammar`,
            arguments: [producer.sourceUri, producer.selectionRange]
        };
    }
    return {
        title: 'Reveal Producer Rule',
        command: `${languageServerModule}.revealRange`,
        arguments: [document, producer.selectionRange]
    };
}

export class LarkAliasProducerItem extends TreeItem {
    public override iconPath: IconPath;
    public override contextValue: string = 'larkAliasProducer';

    constructor(
        extensionUri: Uri,
        public readonly producer: ILarkAliasProducer,
        command: Command
    ) {
        const label = producer.expansionText
            ? `${producer.ruleName}: ${producer.expansionText}`
            : producer.ruleName;
        super(label, TreeItemCollapsibleState.None);

        this.iconPath = buildThemedSvgIconPath(
            extensionUri,
            '_lark_view_rule_dark.svg',
            '_lark_view_rule_light.svg'
        );
        this.description = producer.isImported
            ? path.basename(toVsCodeUri(producer.sourceUri).fsPath)
            : undefined;
        this.tooltip = producer.isImported
            ? `${producer.ruleName} (${toVsCodeUri(producer.sourceUri).fsPath})`
            : producer.ruleName;
        this.command = command;
    }
}

export class LarkAliasNodeItem extends TreeItem {
    public override iconPath: IconPath;
    public override contextValue: string = 'larkAliasNode';

    constructor(
        extensionUri: Uri,
        public readonly node: ILarkAliasNode,
        public readonly producerItems: LarkAliasProducerItem[],
        command?: Command
    ) {
        const collapsible =
            producerItems.length > 1
                ? TreeItemCollapsibleState.Collapsed
                : TreeItemCollapsibleState.None;
        super(node.name, collapsible);

        this.iconPath = buildThemedSvgIconPath(
            extensionUri,
            '_lark_view_alias_dark.svg',
            '_lark_view_alias_light.svg'
        );
        this.description = formatNodeDescription(node);
        const arityText = node.arity.isVariadic
            ? `${node.arity.min}+`
            : `${node.arity.min}..${node.arity.max ?? node.arity.min}`;
        this.tooltip = `${node.name} (${arityText} children)${node.signatureHint ? `\n${node.signatureHint}` : ''}`;
        this.command = command;
    }
}

export class LarkInlinedGroupItem extends TreeItem {
    public override iconPath = new ThemeIcon('symbol-misc');
    public override contextValue: string = 'larkInlinedGroup';

    constructor(public readonly items: LarkAliasNodeItem[]) {
        super('Inlined Helpers (not emitted)', TreeItemCollapsibleState.Collapsed);
        this.description = `${items.length}`;
        this.tooltip = 'Rules prefixed with _ or conditionally inlined wrappers that do not emit standalone tree nodes.';
    }
}

export type LarkAliasTreeElement =
    | LarkAliasNodeItem
    | LarkAliasProducerItem
    | LarkInlinedGroupItem;

export class LarkAliasProvider
    implements TreeDataProvider<LarkAliasTreeElement>, Disposable
{
    private rootItems: LarkAliasTreeElement[] = [];
    private readonly _onDidChangeTreeData = new EventEmitter<
        LarkAliasTreeElement | undefined | void
    >();
    public readonly onDidChangeTreeData: Event<LarkAliasTreeElement | undefined | void> =
        this._onDidChangeTreeData.event;

    constructor(
        private readonly extensionUri: Uri,
        protected document?: TextDocument
    ) {}

    refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element: LarkAliasTreeElement): TreeItem {
        return element;
    }

    getChildren(element?: LarkAliasTreeElement): ProviderResult<LarkAliasTreeElement[]> {
        if (!element) {
            return this.rootItems;
        }
        if (element instanceof LarkInlinedGroupItem) {
            return element.items;
        }
        if (element instanceof LarkAliasNodeItem) {
            return element.producerItems;
        }
        return [];
    }

    clear(): void {
        this.document = undefined;
        if (this.rootItems.length > 0) {
            this.rootItems = [];
            this.refresh();
        }
    }

    clearChildren(document?: TextDocument): void {
        const { id: languageId } = getLanguageInfo();
        if (!document || document.languageId !== languageId) {
            this.clear();
        }
    }

    captureAliases(document: TextDocument, nodes: ILarkAliasNode[]): void {
        if (!shouldCaptureActiveLarkDocument(document, () => this.clear())) {
            return;
        }

        const { module: languageServerModule } = getLanguageServerInfo();
        const emitted: LarkAliasNodeItem[] = [];
        const inlined: LarkAliasNodeItem[] = [];

        for (const node of nodes ?? []) {
            const producerItems = (node.producers ?? []).map((producer) => {
                const command = buildProducerCommand(languageServerModule, document, producer);
                return new LarkAliasProducerItem(this.extensionUri, producer, command);
            });
            const directCommand =
                producerItems.length === 1 ? producerItems[0].command : undefined;
            const item = new LarkAliasNodeItem(
                this.extensionUri,
                node,
                producerItems,
                directCommand
            );
            if (node.isEmitted) {
                emitted.push(item);
            } else {
                inlined.push(item);
            }
        }

        const roots: LarkAliasTreeElement[] = [...emitted];
        if (inlined.length > 0) {
            roots.push(new LarkInlinedGroupItem(inlined));
        }

        this.document = document;
        this.rootItems = roots;
        this.refresh();
    }

    dispose(): void {
        this._onDidChangeTreeData.dispose();
    }
}
