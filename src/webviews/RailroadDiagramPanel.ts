import * as vscode from 'vscode';
import { LarkClient } from '../language-server';
import {
    exportRailroadStandaloneHtml,
    getRailroadSvgStyles,
    renderRailroadSvg
} from '../visualization/railroadRenderer';
import type { ILarkRailroadDiagram } from '../visualization/types';
import {
    createWebviewPanel,
    detectSymbolAtCursor,
    getWorkspaceRootForUri,
    navigateToLarkLocation,
    resolveActiveLarkDocument,
    saveExportedContent,
    SHARED_WEBVIEW_CSS
} from './panelHelpers';
import { loadWorkspaceCustomCss } from './webviewSecurity';

export type RailroadMode = 'single' | 'all';

interface IRailroadWebviewMessage {
    type: string;
    symbol?: string;
    uri?: string;
    line?: number;
    character?: number;
    pinned?: boolean;
    includeTerminals?: boolean;
    expandTemplates?: boolean;
    includeImported?: boolean;
}

function buildRailroadStyles(customCss: string): string {
    return `${SHARED_WEBVIEW_CSS}
${getRailroadSvgStyles()}
.diagram-card { border: 1px solid var(--vscode-panel-border, #cbd5e1); border-radius: 6px; padding: 12px; margin-bottom: 12px; background: var(--vscode-editorWidget-background); width: max-content; min-width: 100%; }
.diagram-card-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.diagram-card-title { font-family: var(--vscode-editor-font-family, monospace); font-weight: 600; font-size: 13px; margin: 0; }
.inline-expanded { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--vscode-panel-border, #94a3b8); }
${customCss}`;
}

function buildRailroadBody(expandTemplates: boolean): string {
    const checked = expandTemplates ? 'checked' : '';
    return `
<div class="toolbar" role="toolbar" aria-label="Railroad diagram controls">
  <label for="rr-search">Filter</label>
  <input id="rr-search" type="search" placeholder="Search rules..." />
  <label class="toggle-label"><input id="rr-pin" type="checkbox" /> Pin rule</label>
  <label class="toggle-label"><input id="rr-terminals" type="checkbox" checked /> Terminals</label>
  <label class="toggle-label"><input id="rr-templates" type="checkbox" ${checked} /> Expand templates</label>
  <label class="toggle-label"><input id="rr-imported" type="checkbox" /> Imported</label>
  <span class="spacer"></span>
  <div class="zoom-group" role="group" aria-label="Zoom controls">
    <button id="rr-zoom-out" type="button" aria-label="Zoom out">−</button>
    <button id="rr-zoom-pct" class="zoom-pct" type="button" title="Reset zoom to 100%">100%</button>
    <button id="rr-zoom-in" type="button" aria-label="Zoom in">+</button>
    <button id="rr-zoom-reset" type="button">Fit</button>
  </div>
  <button id="rr-export-svg" type="button">Export SVG</button>
  <button id="rr-export-html" type="button">Export HTML</button>
</div>
<main id="rr-stage" class="canvas-stage" aria-live="polite"></main>`;
}

export class RailroadDiagramPanel implements vscode.Disposable {
    public static currentPanel: RailroadDiagramPanel | undefined;

    private readonly panel: vscode.WebviewPanel;
    private readonly disposables: vscode.Disposable[] = [];
    private currentUri: string | undefined;
    private currentRuleName: string | undefined;
    private mode: RailroadMode = 'single';
    private pinned = false;
    private includeTerminals = true;
    private expandTemplates = true;
    private includeImported = false;
    private lastDiagrams: ILarkRailroadDiagram[] = [];

    private constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly client: LarkClient,
        mode: RailroadMode,
        uri?: string,
        ruleName?: string
    ) {
        this.mode = mode;
        this.currentUri = uri;
        this.currentRuleName = ruleName;
        this.expandTemplates = vscode.workspace
            .getConfiguration('lark')
            .get<boolean>('railroad.expandTemplates', true);

        const customCss = this.readCustomCss(uri ? vscode.Uri.parse(uri) : undefined);
        this.panel = createWebviewPanel(
            this.extensionUri,
            'larkRailroadDiagram',
            mode === 'single' ? 'Lark Railroad Diagram' : 'Lark Railroad Diagrams (All)',
            'railroad.js',
            buildRailroadStyles(customCss),
            buildRailroadBody(this.expandTemplates)
        );
        this.registerListeners();
    }

    private registerListeners(): void {
        this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
        this.panel.webview.onDidReceiveMessage(
            (message: IRailroadWebviewMessage) => void this.handleMessage(message),
            null,
            this.disposables
        );
        this.disposables.push(
            vscode.window.onDidChangeTextEditorSelection((event) => this.handleSelectionChange(event)),
            vscode.workspace.onDidChangeTextDocument((event) => {
                if (event.document.languageId === 'lark' && event.document.uri.toString() === this.currentUri) {
                    void this.refresh();
                }
            })
        );
    }

    private handleSelectionChange(event: vscode.TextEditorSelectionChangeEvent): void {
        if (this.mode !== 'single' || this.pinned || event.textEditor.document.languageId !== 'lark') {
            return;
        }
        const followCursor = vscode.workspace
            .getConfiguration('lark')
            .get<boolean>('railroad.followCursor', true);
        if (!followCursor) {
            return;
        }
        const symbol = detectSymbolAtCursor(event.textEditor);
        const docUri = event.textEditor.document.uri.toString();
        if (symbol && (symbol !== this.currentRuleName || docUri !== this.currentUri)) {
            this.currentUri = docUri;
            this.currentRuleName = symbol;
            void this.refresh();
        }
    }

    public static show(
        extensionUri: vscode.Uri,
        client: LarkClient,
        mode: RailroadMode,
        explicitUri?: string | vscode.Uri,
        explicitRuleName?: string
    ): RailroadDiagramPanel {
        const doc = resolveActiveLarkDocument(explicitUri);
        const docUri = doc?.uri.toString() ?? (typeof explicitUri === 'string' ? explicitUri : explicitUri?.toString());
        const ruleName = mode === 'single' ? (explicitRuleName ?? detectSymbolAtCursor(vscode.window.activeTextEditor)) : undefined;

        if (RailroadDiagramPanel.currentPanel) {
            const panel = RailroadDiagramPanel.currentPanel;
            panel.mode = mode;
            panel.currentUri = docUri;
            panel.currentRuleName = ruleName;
            panel.panel.title = mode === 'single' ? 'Lark Railroad Diagram' : 'Lark Railroad Diagrams (All)';
            panel.panel.reveal(vscode.ViewColumn.Beside, true);
            void panel.refresh();
            return panel;
        }

        const created = new RailroadDiagramPanel(extensionUri, client, mode, docUri, ruleName);
        RailroadDiagramPanel.currentPanel = created;
        void created.refresh();
        return created;
    }

    public getPanel(): vscode.WebviewPanel {
        return this.panel;
    }

    private readCustomCss(uri?: vscode.Uri): string {
        const configured = vscode.workspace.getConfiguration('lark', uri).get<string>('railroad.customCss', '');
        return loadWorkspaceCustomCss(getWorkspaceRootForUri(uri), configured);
    }

    public async refresh(): Promise<void> {
        if (!this.currentUri) {
            await this.panel.webview.postMessage({ type: 'render', diagrams: [], mode: this.mode });
            return;
        }
        const response = await this.client.getRailroadModel(this.currentUri, {
            ruleName: this.mode === 'single' ? this.currentRuleName : undefined,
            includeTerminals: this.includeTerminals,
            expandTemplates: this.expandTemplates,
            includeImported: this.includeImported
        });
        this.lastDiagrams = response?.diagrams ?? [];
        const diagrams = this.lastDiagrams.map((diagram) => ({
            name: diagram.name,
            kind: diagram.kind,
            sourceUri: diagram.sourceUri,
            line: diagram.selectionRange.start.line,
            character: diagram.selectionRange.start.character,
            svg: renderRailroadSvg(diagram, { expandTemplates: this.expandTemplates })
        }));
        await this.panel.webview.postMessage({ type: 'render', mode: this.mode, diagrams });
    }

    public async handleMessage(msg: IRailroadWebviewMessage): Promise<void> {
        const actions: Readonly<Record<string, () => Promise<void>>> = {
            ready: () => this.refresh(),
            togglePin: async () => {
                this.pinned = Boolean(msg.pinned);
            },
            setOptions: () => this.applyOptions(msg),
            expandSymbol: () => this.expandSymbol(msg.symbol),
            navigateToRange: () => navigateToLarkLocation(msg.uri, msg.line, msg.character),
            exportSvg: () => this.exportSvg(),
            exportHtml: () => this.exportHtml()
        };
        const action = actions[msg.type];
        if (action) {
            await action();
        }
    }

    private async applyOptions(msg: IRailroadWebviewMessage): Promise<void> {
        this.includeTerminals = Boolean(msg.includeTerminals ?? this.includeTerminals);
        this.expandTemplates = Boolean(msg.expandTemplates ?? this.expandTemplates);
        this.includeImported = Boolean(msg.includeImported ?? this.includeImported);
        await this.refresh();
    }

    private async expandSymbol(symbol: string | undefined): Promise<void> {
        if (typeof symbol !== 'string' || !this.currentUri) {
            return;
        }
        const res = await this.client.getRailroadModel(this.currentUri, {
            ruleName: symbol,
            includeTerminals: true,
            expandTemplates: this.expandTemplates,
            includeImported: true
        });
        const found = res?.diagrams[0];
        if (!found) {
            return;
        }
        const svg = renderRailroadSvg(found, { expandTemplates: this.expandTemplates });
        await this.panel.webview.postMessage({
            type: 'expanded',
            name: found.name,
            svg,
            sourceUri: found.sourceUri,
            line: found.selectionRange.start.line,
            character: found.selectionRange.start.character
        });
    }

    private async exportSvg(): Promise<void> {
        const target = this.lastDiagrams[0];
        if (target) {
            await saveExportedContent(`${target.name}.svg`, { SVG: ['svg'] }, renderRailroadSvg(target, { expandTemplates: this.expandTemplates }));
        }
    }

    private async exportHtml(): Promise<void> {
        if (this.lastDiagrams.length === 0) {
            return;
        }
        const customCss = this.readCustomCss(this.currentUri ? vscode.Uri.parse(this.currentUri) : undefined);
        const html = exportRailroadStandaloneHtml(this.lastDiagrams, customCss, { expandTemplates: this.expandTemplates });
        await saveExportedContent('railroad-diagrams.html', { HTML: ['html'] }, html);
    }

    public dispose(): void {
        RailroadDiagramPanel.currentPanel = undefined;
        for (const d of this.disposables) {
            d.dispose();
        }
        this.disposables.length = 0;
    }
}
