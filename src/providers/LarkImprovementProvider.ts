import {
    Command,
    Disposable,
    Event,
    EventEmitter,
    ExtensionContext,
    IconPath,
    ProviderResult,
    TextDocument,
    TreeDataProvider,
    TreeItem,
    TreeItemCollapsibleState,
    Uri,
    window
} from 'vscode';
import { ISerializedRange } from '../commands';
import { getLanguageInfo, getLanguageServerInfo } from '../settings';
import { buildThemedSvgIconPath } from './LarkTreeDataProvider';

const DISMISSED_IMPROVEMENTS_KEY = 'lark.dismissedImprovements';

export interface ILarkImprovementPayload {
    id: string;
    kind:
        | 'left-factor'
        | 'extract-literal'
        | 'inline-bridge'
        | 'collapse-imports'
        | 'template-candidate'
        | string;
    title: string;
    description: string;
    range: ISerializedRange;
    ruleName: string | null;
    action: string;
    actionArgs: Record<string, unknown>;
}

export class ImprovementDismissalStore {
    constructor(private readonly context: ExtensionContext) {}

    public getAll(): Record<string, string[]> {
        const stored = this.context.workspaceState.get<Record<string, string[]>>(
            DISMISSED_IMPROVEMENTS_KEY,
            {}
        );
        const result: Record<string, string[]> = {};
        if (stored && typeof stored === 'object') {
            for (const [uri, ids] of Object.entries(stored)) {
                if (Array.isArray(ids) && ids.length > 0) {
                    result[uri] = [...ids];
                }
            }
        }
        return result;
    }

    public isDismissed(uri: string, id: string): boolean {
        const all = this.getAll();
        return Array.isArray(all[uri]) && all[uri].includes(id);
    }

    public async dismiss(uri: string, id: string): Promise<void> {
        const all = this.getAll();
        const existing = new Set<string>(all[uri] ?? []);
        existing.add(id);
        all[uri] = [...existing];
        await this.context.workspaceState.update(DISMISSED_IMPROVEMENTS_KEY, all);
    }

    public async reset(uri?: string): Promise<void> {
        if (!uri) {
            await this.context.workspaceState.update(DISMISSED_IMPROVEMENTS_KEY, {});
            return;
        }
        const all = this.getAll();
        delete all[uri];
        await this.context.workspaceState.update(DISMISSED_IMPROVEMENTS_KEY, all);
    }
}

export class LarkImprovementItem extends TreeItem {
    public override iconPath: IconPath;
    public override contextValue: string = 'larkImprovementItem';

    constructor(
        extensionUri: Uri,
        public readonly documentUri: string,
        public readonly payload: ILarkImprovementPayload,
        command?: Command
    ) {
        super(payload.title, TreeItemCollapsibleState.None);

        this.iconPath = buildThemedSvgIconPath(
            extensionUri,
            '_lark_view_improvement_dark.svg',
            '_lark_view_improvement_light.svg'
        );
        this.description = payload.kind;
        this.tooltip = payload.description || payload.title;
        this.command = command;
    }
}

export class LarkImprovementProvider implements TreeDataProvider<LarkImprovementItem>, Disposable {
    private items: LarkImprovementItem[] = [];
    private lastEntries: ILarkImprovementPayload[] = [];
    private readonly _onDidChangeTreeData = new EventEmitter<
        LarkImprovementItem | undefined | void
    >();
    public readonly onDidChangeTreeData: Event<LarkImprovementItem | undefined | void> =
        this._onDidChangeTreeData.event;

    constructor(
        private readonly extensionUri: Uri,
        private readonly dismissalStore: ImprovementDismissalStore,
        protected document?: TextDocument
    ) {}

    public refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    public getTreeItem(element: LarkImprovementItem): TreeItem {
        return element;
    }

    public getChildren(element?: LarkImprovementItem): ProviderResult<LarkImprovementItem[]> {
        if (element) {
            return [];
        }
        return this.items;
    }

    public clear(): void {
        this.document = undefined;
        this.lastEntries = [];
        if (this.items.length > 0) {
            this.items = [];
            this.refresh();
        }
    }

    public getActiveDocumentUri(): string | undefined {
        return this.document?.uri.toString();
    }

    public refilter(): void {
        if (!this.document) {
            return;
        }
        this.captureImprovements(this.document, this.lastEntries);
    }

    public captureImprovements(
        document: TextDocument,
        entries: ILarkImprovementPayload[]
    ): void {
        const activeDocument = window.activeTextEditor?.document;
        if (activeDocument && activeDocument.uri.toString() !== document.uri.toString()) {
            return;
        }

        const { id: languageId } = getLanguageInfo();
        if (document.languageId !== languageId) {
            this.clear();
            return;
        }

        const docUri = document.uri.toString();
        const { module: languageServerModule } = getLanguageServerInfo();
        this.document = document;
        this.lastEntries = Array.isArray(entries) ? [...entries] : [];

        this.items = this.lastEntries
            .filter((entry) => !this.dismissalStore.isDismissed(docUri, entry.id))
            .map((entry) => {
                const command: Command = {
                    title: 'Reveal Improvement',
                    command: `${languageServerModule}.revealRange`,
                    arguments: [document, entry.range]
                };
                return new LarkImprovementItem(this.extensionUri, docUri, entry, command);
            });

        this.refresh();
    }

    public dispose(): void {
        this._onDidChangeTreeData.dispose();
    }
}
