import * as vscode from 'vscode';
import { LarkClient } from '../language-server';
import {
    exportGraphDot,
    fromDependencyGraph,
    fromLalrGraph,
    getGraphSvgStyles,
    renderGraphSvg
} from '../visualization/graphRenderer';
import type { ILarkDependencyGraphResponse, ILarkLalrGraphResponse, INodePosition } from '../visualization/types';
import {
    createWebviewPanel,
    navigateToLarkLocation,
    resolveActiveLarkDocument,
    saveExportedContent,
    SHARED_WEBVIEW_CSS
} from './panelHelpers';

export type GraphTab = 'dependency' | 'lalr';
const POSITIONS_STATE_KEY = 'lark.graphPositions.v1';

interface IGraphWebviewMessage {
    type: string;
    tab?: GraphTab;
    ruleFilter?: string;
    includeTerminals?: boolean;
    includeImported?: boolean;
    graphKey?: string;
    nodeId?: string;
    x?: number;
    y?: number;
    uri?: string;
    line?: number;
    character?: number;
}

const GRAPH_STYLES = `${SHARED_WEBVIEW_CSS}
${getGraphSvgStyles()}
.graph-layout { display: flex; flex: 1 1 auto; min-height: 0; overflow: hidden; }
.graph-main { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; }
.graph-inspector { width: 290px; flex: 0 0 290px; border-left: 1px solid var(--vscode-panel-border, #cbd5e1); background: var(--vscode-sideBar-background, var(--vscode-editorWidget-background)); overflow-y: auto; padding: 12px; }
.inspector-section { margin-bottom: 14px; }
.inspector-section h3 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; margin: 0 0 6px 0; color: var(--vscode-descriptionForeground); }
.inspector-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 4px; }
.inspector-item { padding: 4px 6px; border-radius: 4px; font-family: var(--vscode-editor-font-family, monospace); font-size: 11px; background: var(--vscode-editorWidget-background); border: 1px solid var(--vscode-panel-border, #e2e8f0); }
.inspector-item.clickable { cursor: pointer; }
.inspector-item.conflict { border-color: #ea580c; }`;

function buildGraphBody(tab: GraphTab): string {
    const depSelected = tab === 'dependency';
    return `
<div class="tablist" role="tablist" aria-label="Grammar graph views">
  <button id="tab-dep" class="tab-btn" type="button" role="tab" data-panel="panel-graph" aria-selected="${depSelected}" tabindex="${depSelected ? '0' : '-1'}">Dependencies</button>
  <button id="tab-lalr" class="tab-btn" type="button" role="tab" data-panel="panel-graph" aria-selected="${!depSelected}" tabindex="${depSelected ? '-1' : '0'}">LALR(1) States</button>
</div>
<div class="toolbar" role="toolbar" aria-label="Graph controls">
  <span id="dep-controls">
    <label class="toggle-label"><input id="gr-terminals" type="checkbox" checked /> Terminals</label>
    <label class="toggle-label"><input id="gr-imported" type="checkbox" checked /> Imported</label>
  </span>
  <span id="lalr-controls" hidden>
    <label for="gr-rule-filter">Rule filter</label>
    <input id="gr-rule-filter" type="search" placeholder="Filter by rule..." />
  </span>
  <span class="spacer"></span>
  <div class="zoom-group" role="group" aria-label="Zoom controls">
    <button id="gr-zoom-out" type="button" aria-label="Zoom out">−</button>
    <button id="gr-zoom-pct" class="zoom-pct" type="button" title="Reset zoom to 100%">100%</button>
    <button id="gr-zoom-in" type="button" aria-label="Zoom in">+</button>
    <button id="gr-zoom-reset" type="button">Fit</button>
  </div>
  <button id="gr-reset-layout" type="button">Reset Layout</button>
  <button id="gr-export-svg" type="button">Export SVG</button>
  <button id="gr-export-dot" type="button">Export DOT</button>
</div>
<div id="gr-banner" hidden></div>
<div class="graph-layout">
  <div class="graph-main" id="panel-graph" role="tabpanel" aria-labelledby="${depSelected ? 'tab-dep' : 'tab-lalr'}">
    <main id="gr-stage" class="canvas-stage" aria-live="polite"></main>
  </div>
  <aside id="gr-inspector" class="graph-inspector" aria-label="Graph inspector"></aside>
</div>`;
}

export class GraphPanel implements vscode.Disposable {
    public static currentPanel: GraphPanel | undefined;

    private readonly panel: vscode.WebviewPanel;
    private readonly disposables: vscode.Disposable[] = [];
    private activeTab: GraphTab;
    private currentUri: string | undefined;
    private includeTerminals = true;
    private includeImported = true;
    private ruleFilter = '';
    private depModel: ILarkDependencyGraphResponse | undefined;
    private lalrModel: ILarkLalrGraphResponse | undefined;

    private constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly client: LarkClient,
        tab: GraphTab,
        uri?: string
    ) {
        this.activeTab = tab;
        this.currentUri = uri;
        this.panel = createWebviewPanel(
            this.context.extensionUri,
            'larkGrammarGraph',
            'Lark Grammar Graphs',
            'graph.js',
            GRAPH_STYLES,
            buildGraphBody(tab)
        );
        this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
        this.panel.webview.onDidReceiveMessage(
            (message: IGraphWebviewMessage) => void this.handleMessage(message),
            null,
            this.disposables
        );
        this.disposables.push(
            vscode.workspace.onDidChangeTextDocument((event) => {
                if (event.document.languageId === 'lark' && event.document.uri.toString() === this.currentUri) {
                    void this.refresh();
                }
            })
        );
    }

    public static show(
        context: vscode.ExtensionContext,
        client: LarkClient,
        tab: GraphTab,
        explicitUri?: string | vscode.Uri
    ): GraphPanel {
        const doc = resolveActiveLarkDocument(explicitUri);
        const docUri = doc?.uri.toString() ?? (typeof explicitUri === 'string' ? explicitUri : explicitUri?.toString());

        if (GraphPanel.currentPanel) {
            const panel = GraphPanel.currentPanel;
            panel.activeTab = tab;
            panel.currentUri = docUri;
            panel.panel.reveal(vscode.ViewColumn.Beside, true);
            void panel.refresh();
            return panel;
        }

        const created = new GraphPanel(context, client, tab, docUri);
        GraphPanel.currentPanel = created;
        void created.refresh();
        return created;
    }

    public getPanel(): vscode.WebviewPanel {
        return this.panel;
    }

    private getGraphKey(): string {
        return `${this.activeTab}:${this.currentUri ?? 'none'}`;
    }

    private getAllPositions(): Record<string, Record<string, INodePosition>> {
        return this.context.workspaceState.get<Record<string, Record<string, INodePosition>>>(POSITIONS_STATE_KEY, {});
    }

    private getSavedPositions(): Record<string, INodePosition> {
        return this.getAllPositions()[this.getGraphKey()] ?? {};
    }

    private async saveNodePosition(graphKey: string, nodeId: string, x: number, y: number): Promise<void> {
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
            return;
        }
        const all = { ...this.getAllPositions() };
        all[graphKey] = { ...(all[graphKey] ?? {}), [nodeId]: { x, y } };
        await this.context.workspaceState.update(POSITIONS_STATE_KEY, all);
    }

    private async resetLayout(): Promise<void> {
        const all = { ...this.getAllPositions() };
        delete all[this.getGraphKey()];
        await this.context.workspaceState.update(POSITIONS_STATE_KEY, all);
        await this.refresh();
    }

    public async refresh(): Promise<void> {
        if (!this.currentUri) {
            await this.panel.webview.postMessage({
                type: 'render',
                tab: this.activeTab,
                graphKey: this.getGraphKey(),
                svg: '',
                error: 'Open a .lark grammar file to inspect its graphs.'
            });
            return;
        }
        if (this.activeTab === 'dependency') {
            await this.refreshDependencyGraph(this.currentUri);
        } else {
            await this.refreshLalrGraph(this.currentUri);
        }
    }

    private async refreshDependencyGraph(uri: string): Promise<void> {
        this.depModel = await this.client.getDependencyGraph(uri, {
            includeTerminals: this.includeTerminals,
            includeImported: this.includeImported
        });
        const model = this.depModel;
        const { nodes, edges } = model ? fromDependencyGraph(model) : { nodes: [], edges: [] };
        const svg = renderGraphSvg(nodes, edges, {
            title: 'Rule & module dependency graph',
            positionOverrides: this.getSavedPositions()
        });
        await this.panel.webview.postMessage({
            type: 'render',
            tab: 'dependency',
            graphKey: this.getGraphKey(),
            svg,
            cycles: model?.cycles ?? [],
            unreachable: (model?.nodes ?? []).filter((n) => !n.isReachable).map((n) => n.id)
        });
    }

    private async refreshLalrGraph(uri: string): Promise<void> {
        const maxStates = vscode.workspace.getConfiguration('lark').get<number>('graphs.maxLalrStates', 250);
        this.lalrModel = await this.client.getLalrStateGraph(uri, {
            ruleFilter: this.ruleFilter || undefined,
            maxStates
        });
        const model = this.lalrModel;
        const { nodes, edges } = model ? fromLalrGraph(model) : { nodes: [], edges: [] };
        const svg = renderGraphSvg(nodes, edges, {
            title: 'LALR(1) automaton state graph',
            positionOverrides: this.getSavedPositions()
        });
        await this.panel.webview.postMessage({
            type: 'render',
            tab: 'lalr',
            graphKey: this.getGraphKey(),
            svg,
            ok: model?.ok ?? false,
            error: model?.error ?? null,
            truncated: model?.truncated ?? false,
            totalStates: model?.totalStates ?? 0,
            states: model?.states ?? [],
            conflicts: model?.conflicts ?? []
        });
    }

    public async handleMessage(msg: IGraphWebviewMessage): Promise<void> {
        const actions: Readonly<Record<string, () => Promise<void>>> = {
            ready: () => this.refresh(),
            switchTab: () => this.switchTab(msg.tab),
            setDepOptions: () => this.setDepOptions(msg),
            setRuleFilter: () => this.setRuleFilter(msg.ruleFilter),
            saveNodePosition: () => this.handleSavePosition(msg),
            resetLayout: () => this.resetLayout(),
            navigateToRange: () => navigateToLarkLocation(msg.uri, msg.line, msg.character),
            exportSvg: () => this.exportSvg(),
            exportDot: () => this.exportDot()
        };
        const action = actions[msg.type];
        if (action) {
            await action();
        }
    }

    private async switchTab(tab: GraphTab | undefined): Promise<void> {
        if (tab === 'dependency' || tab === 'lalr') {
            this.activeTab = tab;
            await this.refresh();
        }
    }

    private async setDepOptions(msg: IGraphWebviewMessage): Promise<void> {
        this.includeTerminals = Boolean(msg.includeTerminals ?? this.includeTerminals);
        this.includeImported = Boolean(msg.includeImported ?? this.includeImported);
        await this.refresh();
    }

    private async setRuleFilter(ruleFilter: string | undefined): Promise<void> {
        this.ruleFilter = typeof ruleFilter === 'string' ? ruleFilter : '';
        await this.refresh();
    }

    private async handleSavePosition(msg: IGraphWebviewMessage): Promise<void> {
        if (typeof msg.graphKey === 'string' && typeof msg.nodeId === 'string' && typeof msg.x === 'number' && typeof msg.y === 'number') {
            await this.saveNodePosition(msg.graphKey, msg.nodeId, msg.x, msg.y);
        }
    }

    private getActiveGraphData(): { name: string; nodes: ReturnType<typeof fromDependencyGraph>['nodes']; edges: ReturnType<typeof fromDependencyGraph>['edges'] } {
        if (this.activeTab === 'dependency' && this.depModel) {
            return { name: 'LarkDependencyGraph', ...fromDependencyGraph(this.depModel) };
        }
        if (this.activeTab === 'lalr' && this.lalrModel) {
            return { name: 'LarkLalrStateGraph', ...fromLalrGraph(this.lalrModel) };
        }
        return { name: 'LarkGraph', nodes: [], edges: [] };
    }

    private async exportSvg(): Promise<void> {
        const data = this.getActiveGraphData();
        const svg = renderGraphSvg(data.nodes, data.edges, { title: data.name, positionOverrides: this.getSavedPositions() });
        await saveExportedContent(`${data.name}.svg`, { SVG: ['svg'] }, svg);
    }

    private async exportDot(): Promise<void> {
        const data = this.getActiveGraphData();
        await saveExportedContent(`${data.name}.dot`, { 'Graphviz DOT': ['dot'] }, exportGraphDot(data.nodes, data.edges, data.name));
    }

    public dispose(): void {
        GraphPanel.currentPanel = undefined;
        for (const d of this.disposables) {
            d.dispose();
        }
        this.disposables.length = 0;
    }
}
