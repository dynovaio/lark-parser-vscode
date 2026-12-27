import * as vscode from 'vscode';
import { LarkClient } from '../language-server';
import { exportParseTreeDot, exportParseTreeJson, getParseTreeSvgStyles, renderParseTreeSvg } from '../visualization/parseTreeRenderer';
import { treeHasAmbiguity } from '../visualization/playgroundHelpers';
import { deleteTestCase, loadTestCases, upsertTestCase } from '../visualization/testCaseStore';
import type { ILarkParsePreviewResponse, ILarkSavedTestCase } from '../visualization/types';
import { createWebviewPanel, getWorkspaceRootForUri, navigateToLarkLocation, resolveActiveLarkDocument, saveExportedContent, SHARED_WEBVIEW_CSS } from './panelHelpers';
import { ILinkedInputState, PlaygroundInputLink } from './PlaygroundInputLink';

interface IPlaygroundMessage {
    type: string;
    inputText?: string;
    startRule?: string;
    parser?: 'earley' | 'lalr';
    lexer?: string;
    ambiguity?: 'resolve' | 'explicit';
    keepAllTokens?: boolean;
    maybePlaceholders?: boolean;
    layoutMode?: 'compact' | 'cluster';
    orientation?: 'vertical' | 'horizontal';
    showAllAmbigBranches?: boolean;
    nodeId?: string;
    ambigId?: string;
    ambigIndex?: number;
    startOffset?: number;
    endOffset?: number;
    testCase?: Partial<ILarkSavedTestCase>;
    testCaseId?: string;
    uri?: string;
    line?: number;
    character?: number;
}

const PLAYGROUND_STYLES = `${SHARED_WEBVIEW_CSS}
${getParseTreeSvgStyles()}
.pg-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--vscode-panel-border, #cbd5e1); background: var(--vscode-editorWidget-background); }
.pg-row-config { justify-content: space-between; gap: 12px; }
.pg-group { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.pg-divider { width: 1px; height: 18px; background: var(--vscode-panel-border, #94a3b8); opacity: 0.6; }
.source-pill { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-family: var(--vscode-editor-font-family, monospace); background: rgba(124, 58, 237, 0.16); border: 1px solid rgba(124, 58, 237, 0.5); color: var(--vscode-editor-foreground, var(--vscode-foreground)); }
.status-pill { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600; border: 1px solid transparent; }
.status-pill.ok { background: rgba(22, 163, 74, 0.16); border-color: rgba(22, 163, 74, 0.55); color: var(--vscode-editor-foreground, var(--vscode-foreground)); }
.status-pill.err { background: rgba(220, 38, 38, 0.16); border-color: rgba(220, 38, 38, 0.55); color: var(--vscode-editor-foreground, var(--vscode-foreground)); }
.btn-ghost { background: transparent; border-color: transparent; color: var(--vscode-descriptionForeground); }
.btn-ghost:hover { border-color: var(--vscode-panel-border, #94a3b8); color: var(--vscode-foreground); }
.btn-link { background: transparent; border: none; padding: 0; color: var(--vscode-textLink-foreground, #60a5fa); text-decoration: underline; font-size: 12px; cursor: pointer; }
.segmented { display: inline-flex; border: 1px solid var(--vscode-input-border, var(--vscode-panel-border, #94a3b8)); border-radius: 5px; overflow: hidden; }
.segmented button { border: none; border-radius: 0; background: transparent; padding: 3px 10px; }
.segmented button[aria-checked="true"] { background: rgba(124, 58, 237, 0.24); color: var(--vscode-editor-foreground, var(--vscode-foreground)); outline: 1px solid var(--vscode-focusBorder, #7c3aed); outline-offset: -1px; font-weight: 600; }
.popover-anchor { position: relative; display: inline-flex; }
.popover-panel { position: absolute; inset-block-start: calc(100% + 4px); inset-inline-end: 0; z-index: 20; min-width: 220px; padding: 10px; border-radius: 6px; border: 1px solid var(--vscode-panel-border, #94a3b8); background: var(--vscode-editorWidget-background); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35); display: flex; flex-direction: column; gap: 8px; }
.popover-panel[hidden] { display: none; }
.popover-field { display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; }
.menu-item-btn { width: 100%; text-align: left; background: transparent; border-color: transparent; padding: 5px 8px; border-radius: 4px; }
.menu-item-btn:hover { background: var(--vscode-list-hoverBackground); }
.zoom-group { display: inline-flex; align-items: center; border: 1px solid var(--vscode-input-border, var(--vscode-panel-border, #94a3b8)); border-radius: 4px; overflow: hidden; }
.zoom-group button { border: none; border-radius: 0; background: transparent; padding: 3px 7px; }
.zoom-pct { font-size: 11px; min-width: 38px; text-align: center; color: var(--vscode-descriptionForeground); }
.pg-body { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow: hidden; }
.pg-inline-pane { padding: 8px 12px; border-bottom: 1px solid var(--vscode-panel-border, #cbd5e1); background: var(--vscode-editor-background); }
.pg-inline-pane[hidden] { display: none; }
.pg-textarea { width: 100%; min-height: 76px; max-height: 200px; resize: vertical; font-family: var(--vscode-editor-font-family, monospace); padding: 6px 8px; }
.pg-error-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pg-error-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; align-items: center; }
.chip { display: inline-block; padding: 1px 6px; border-radius: 10px; font-size: 11px; font-family: ui-monospace, monospace; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
.pg-case-results { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 12px; font-size: 11px; border-bottom: 1px solid var(--vscode-panel-border, #cbd5e1); }
.pg-case-results:empty { display: none; }
.case-pass { color: #16a34a; }
.case-fail { color: #dc2626; }
.pg-output { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.pg-tabpanel { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; overflow: auto; }
.pg-tabpanel[hidden] { display: none; }
.table-wrapper { overflow: auto; padding: 12px; flex: 1 1 auto; }
table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 12px; }
caption { text-align: left; font-weight: 600; margin-bottom: 8px; }
thead { position: sticky; inset-block-start: 0; background: var(--vscode-editorWidget-background); z-index: 1; }
th, td { text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--vscode-panel-border, #e2e8f0); font-family: var(--vscode-editor-font-family, monospace); }
tbody tr { cursor: pointer; }
tbody tr:hover { background: var(--vscode-list-hoverBackground); }
.pretty-pre { margin: 0; padding: 12px; font-family: var(--vscode-editor-font-family, monospace); font-size: 12px; white-space: pre; overflow: auto; }`;

function buildHeaderRow(): string {
    return `<div class="pg-row" role="group" aria-label="Input source and status">
  <span id="pg-source-pill" class="source-pill">Inline input</span>
  <button id="pg-open-editor" type="button">Open in Editor</button>
  <button id="pg-link-file" type="button">Link…</button>
  <button id="pg-unlink-input" class="btn-ghost" type="button" hidden>Unlink</button>
  <span class="spacer"></span>
  <span id="pg-status" class="status-pill ok" aria-live="polite">Ready</span>
  <div class="popover-anchor">
    <button id="pg-options-btn" type="button" aria-expanded="false" aria-haspopup="dialog" aria-controls="pg-options-panel">Options ▾</button>
    <div id="pg-options-panel" class="popover-panel" role="dialog" aria-label="Advanced parser options" hidden>
      <div class="popover-field"><label for="pg-lexer">Lexer</label><select id="pg-lexer"><option value="auto">auto</option><option value="contextual">contextual</option><option value="basic">basic</option><option value="dynamic">dynamic</option><option value="dynamic_complete">dynamic_complete</option></select></div>
      <div class="popover-field"><label for="pg-ambiguity">Ambiguity</label><select id="pg-ambiguity"><option value="resolve">resolve</option><option value="explicit">explicit</option></select></div>
      <label class="toggle-label"><input id="pg-keep-tokens" type="checkbox" /> Keep all tokens</label>
      <label class="toggle-label"><input id="pg-placeholders" type="checkbox" /> Maybe placeholders</label>
    </div>
  </div>
  <button id="pg-run" class="primary" type="button">Run</button>
</div>`;
}

function buildConfigRow(): string {
    return `<div class="pg-row pg-row-config" role="group" aria-label="Quick parser configuration and test cases">
  <div class="pg-group" role="group" aria-label="Parser settings">
    <label for="pg-start">Start</label><select id="pg-start" aria-label="Start rule"></select>
    <span class="pg-divider" aria-hidden="true"></span>
    <span id="pg-parser-label">Parser</span>
    <div class="segmented" role="radiogroup" aria-labelledby="pg-parser-label">
      <button id="pg-parser-earley" type="button" role="radio" data-parser="earley" aria-checked="true">Earley</button>
      <button id="pg-parser-lalr" type="button" role="radio" data-parser="lalr" aria-checked="false">LALR</button>
    </div>
  </div>
  <div class="pg-group" role="group" aria-label="Saved test cases">
    <label for="pg-case-select">Cases</label><select id="pg-case-select"><option value="">Select case…</option></select>
    <button id="pg-case-save" type="button">Save</button>
    <button id="pg-case-delete" class="btn-ghost" type="button" disabled hidden>Delete</button>
    <button id="pg-case-run-all" type="button">▶ Run All</button>
  </div>
</div>`;
}

function buildTreeToolbar(): string {
    return `<div class="toolbar">
  <label for="pg-layout">Layout</label><select id="pg-layout"><option value="compact">Compact</option><option value="cluster">Cluster</option></select>
  <label for="pg-orient">Direction</label><select id="pg-orient"><option value="vertical">Vertical</option><option value="horizontal">Horizontal</option></select>
  <label id="pg-ambig-wrap" class="toggle-label" hidden><input id="pg-show-all-ambig" type="checkbox" /> Compare all _ambig</label>
  <span class="spacer"></span>
  <div class="zoom-group" role="group" aria-label="Zoom controls">
    <button id="pg-zoom-out" type="button" aria-label="Zoom out">−</button>
    <span id="pg-zoom-pct" class="zoom-pct">100%</span>
    <button id="pg-zoom-in" type="button" aria-label="Zoom in">+</button>
    <button id="pg-zoom-reset" type="button">Fit</button>
  </div>
  <div class="popover-anchor">
    <button id="pg-export-btn" type="button" aria-expanded="false" aria-haspopup="menu" aria-controls="pg-export-menu">Export ▾</button>
    <div id="pg-export-menu" class="popover-panel" role="menu" aria-label="Export parse tree" hidden>
      <button id="pg-export-svg" class="menu-item-btn" type="button" role="menuitem">SVG (.svg)</button>
      <button id="pg-export-json" class="menu-item-btn" type="button" role="menuitem">JSON (.json)</button>
      <button id="pg-export-dot" class="menu-item-btn" type="button" role="menuitem">Graphviz DOT (.dot)</button>
    </div>
  </div>
</div>`;
}

function buildPlaygroundBody(debounceMs: number): string {
    return `${buildHeaderRow()}
${buildConfigRow()}
<div id="pg-case-results" class="pg-case-results" aria-live="polite"></div>
<div class="pg-body">
  <section id="pg-inline-pane" class="pg-inline-pane" aria-label="Inline test input">
    <textarea id="pg-input" class="pg-textarea" data-debounce-ms="${debounceMs}" aria-label="Test input" spellcheck="false" placeholder="Type sample input here, or click 'Open in Editor' for line numbers, multi-cursor, and native diagnostics…"></textarea>
  </section>
  <div id="pg-warnings" class="warn-banner" hidden></div>
  <div id="pg-error" class="alert-banner" role="alert" hidden></div>
  <div class="pg-output">
    <div class="tablist" role="tablist" aria-label="Parse output views">
      <button id="tab-tree" class="tab-btn" type="button" role="tab" data-panel="panel-tree" aria-selected="true" tabindex="0">Parse Tree</button>
      <button id="tab-tokens" class="tab-btn" type="button" role="tab" data-panel="panel-tokens" aria-selected="false" tabindex="-1">Token Stream</button>
      <button id="tab-pretty" class="tab-btn" type="button" role="tab" data-panel="panel-pretty" aria-selected="false" tabindex="-1">Pretty Text</button>
    </div>
    <div id="panel-tree" class="pg-tabpanel" role="tabpanel" aria-labelledby="tab-tree">
      ${buildTreeToolbar()}
      <main id="pg-tree-stage" class="canvas-stage" aria-live="polite"></main>
    </div>
    <div id="panel-tokens" class="pg-tabpanel" role="tabpanel" aria-labelledby="tab-tokens" hidden>
      <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="tokens-caption">
        <table><caption id="tokens-caption">Token Stream</caption><thead><tr><th scope="col">#</th><th scope="col">Type</th><th scope="col">Value</th><th scope="col">Line:Col</th><th scope="col">Offsets</th></tr></thead><tbody id="pg-tokens-body"></tbody></table>
      </div>
    </div>
    <div id="panel-pretty" class="pg-tabpanel" role="tabpanel" aria-labelledby="tab-pretty" hidden>
      <div class="toolbar"><button id="pg-copy-pretty" type="button">Copy Pretty Text</button></div><pre id="pg-pretty-pre" class="pretty-pre"></pre>
    </div>
  </div>
</div>`;
}

function buildResultPayload(response: ILarkParsePreviewResponse | undefined, fallbackStartRule: string, treeSvg: string): Record<string, unknown> {
    return {
        type: 'result',
        ok: Boolean(response?.ok),
        startRule: response?.startRule ?? fallbackStartRule,
        availableStartRules: response?.availableStartRules ?? [],
        warnings: response?.warnings ?? [],
        cacheHit: Boolean(response?.cacheHit),
        tokens: response?.tokens ?? [],
        treeSvg,
        hasAmbiguity: treeHasAmbiguity(response?.parseTree),
        prettyText: response?.prettyText ?? '',
        treeTruncated: Boolean(response?.treeTruncated),
        error: response?.error ?? null
    };
}

export class PlaygroundPanel implements vscode.Disposable {
    public static currentPanel: PlaygroundPanel | undefined;

    private readonly panel: vscode.WebviewPanel;
    private readonly inputLink: PlaygroundInputLink;
    private readonly disposables: vscode.Disposable[] = [];
    private currentUri: string | undefined;
    private inputText = '';
    private startRule: string | undefined;
    private parser: 'earley' | 'lalr' = 'earley';
    private lexer = 'auto';
    private ambiguity: 'resolve' | 'explicit' = 'resolve';
    private keepAllTokens = false;
    private maybePlaceholders = false;
    private layoutMode: 'compact' | 'cluster' = 'compact';
    private orientation: 'vertical' | 'horizontal' = 'vertical';
    private showAllAmbigBranches = false;
    private collapsedIds = new Set<string>();
    private selectedAmbigBranches: Record<string, number> = {};
    private lastResponse: ILarkParsePreviewResponse | undefined;
    private debounceTimer: NodeJS.Timeout | undefined;

    private constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly client: LarkClient,
        uri?: string,
        startRule?: string,
        initialInput?: string
    ) {
        this.currentUri = uri;
        this.startRule = startRule;
        this.inputText = initialInput ?? '';
        const debounceMs = vscode.workspace.getConfiguration('lark').get<number>('playground.debounce', 150);
        this.panel = createWebviewPanel(this.extensionUri, 'larkLivePlayground', 'Lark Live Playground', 'playground.js', PLAYGROUND_STYLES, buildPlaygroundBody(debounceMs));
        this.inputLink = new PlaygroundInputLink(
            () => this.panel,
            () => this.currentUri,
            (text) => {
                this.inputText = text;
                this.scheduleRun();
            },
            (state) => void this.postLinkState(state)
        );
        this.disposables.push(this.inputLink);
        this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
        this.panel.webview.onDidReceiveMessage((msg: IPlaygroundMessage) => void this.handleMessage(msg), null, this.disposables);
        this.disposables.push(vscode.workspace.onDidChangeTextDocument((event) => {
            if (event.document.languageId === 'lark' && event.document.uri.toString() === this.currentUri) {
                this.scheduleRun();
            }
        }));
    }

    public static show(extensionUri: vscode.Uri, client: LarkClient, explicitUri?: string | vscode.Uri, explicitRuleName?: string, initialInput?: string): PlaygroundPanel {
        const doc = resolveActiveLarkDocument(explicitUri);
        const docUri = doc?.uri.toString() ?? (typeof explicitUri === 'string' ? explicitUri : explicitUri?.toString());
        if (PlaygroundPanel.currentPanel) {
            const panel = PlaygroundPanel.currentPanel;
            if (docUri) {
                panel.currentUri = docUri;
            }
            if (explicitRuleName) {
                panel.startRule = explicitRuleName;
            }
            panel.panel.reveal(vscode.ViewColumn.Beside, true);
            if (initialInput !== undefined) {
                void panel.applyInputText(initialInput);
            }
            void panel.sendSavedCases();
            void panel.runParse();
            return panel;
        }
        const created = new PlaygroundPanel(extensionUri, client, docUri, explicitRuleName, initialInput);
        PlaygroundPanel.currentPanel = created;
        return created;
    }

    public getPanel(): vscode.WebviewPanel {
        return this.panel;
    }

    public getLinkedInputUri(): vscode.Uri | undefined {
        return this.inputLink.getLinkedUri();
    }

    private async applyInputText(text: string): Promise<void> {
        this.inputText = text;
        const replaced = await this.inputLink.replaceText(text);
        if (!replaced) {
            await this.panel.webview.postMessage({ type: 'setInput', inputText: text });
        }
    }

    private async postLinkState(state: ILinkedInputState): Promise<void> {
        await this.panel.webview.postMessage({ type: 'linkState', ...state });
    }

    private scheduleRun(): void {
        if (this.debounceTimer) {
            clearTimeout(this.debounceTimer);
        }
        const delay = vscode.workspace.getConfiguration('lark').get<number>('playground.debounce', 150);
        this.debounceTimer = setTimeout(() => void this.runParse(), delay);
    }

    private getWorkspaceAndGrammarPath(): { root: string; grammarPath: string } | undefined {
        if (!this.currentUri) {
            return undefined;
        }
        const uri = vscode.Uri.parse(this.currentUri);
        const root = uri.scheme === 'file' ? getWorkspaceRootForUri(uri) : undefined;
        return root ? { root, grammarPath: uri.fsPath } : undefined;
    }

    private async sendSavedCases(): Promise<void> {
        const paths = this.getWorkspaceAndGrammarPath();
        await this.panel.webview.postMessage({ type: 'cases', cases: paths ? loadTestCases(paths.root, paths.grammarPath) : [] });
    }

    private renderTreeSvg(): string {
        const tree = this.lastResponse?.parseTree;
        if (!tree) {
            return '';
        }
        return renderParseTreeSvg(tree, { layoutMode: this.layoutMode, orientation: this.orientation, collapsedIds: this.collapsedIds, selectedAmbigBranches: this.selectedAmbigBranches, showAllAmbigBranches: this.showAllAmbigBranches });
    }

    public async runParse(): Promise<void> {
        if (!this.currentUri) {
            await this.panel.webview.postMessage({ type: 'result', ok: false, error: { message: 'Open a .lark grammar file to use the Live Playground.', expected: [], line: 0, character: 0, offset: 0, length: 0, context: '' } });
            return;
        }
        const liveLinkedText = this.inputLink.readCurrentText();
        if (liveLinkedText !== undefined) {
            this.inputText = liveLinkedText;
        }
        this.lastResponse = await this.client.getParsePreview(this.currentUri, { inputText: this.inputText, startRule: this.startRule, parser: this.parser, lexer: this.lexer, ambiguity: this.ambiguity, keepAllTokens: this.keepAllTokens, maybePlaceholders: this.maybePlaceholders });
        this.collapsedIds.clear();
        this.inputLink.updateDiagnostics(this.lastResponse?.ok ? null : this.lastResponse?.error);
        const treeSvg = this.lastResponse?.parseTree ? this.renderTreeSvg() : '';
        await this.panel.webview.postMessage(buildResultPayload(this.lastResponse, this.startRule ?? '', treeSvg));
    }

    private async runAllSavedCases(): Promise<void> {
        const paths = this.getWorkspaceAndGrammarPath();
        if (!paths || !this.currentUri) {
            return;
        }
        const results: Array<{ id: string; name: string; pass: boolean; detail: string }> = [];
        for (const tc of loadTestCases(paths.root, paths.grammarPath)) {
            const res = await this.client.getParsePreview(this.currentUri, { inputText: tc.input, startRule: tc.startRule, parser: tc.parser, lexer: tc.lexer, ambiguity: tc.ambiguity, keepAllTokens: tc.keepAllTokens, maybePlaceholders: tc.maybePlaceholders });
            const actualOk = Boolean(res?.ok);
            results.push({ id: tc.id, name: tc.name, pass: actualOk === (tc.expectedOk ?? true), detail: actualOk ? 'ok' : (res?.error?.kind ?? 'error') });
        }
        await this.panel.webview.postMessage({ type: 'caseResults', results });
    }

    public async handleMessage(msg: IPlaygroundMessage): Promise<void> {
        const actions: Readonly<Record<string, () => Promise<void>>> = {
            ready: async () => {
                await this.postLinkState(this.inputLink.getState());
                await this.panel.webview.postMessage({ type: 'setInput', inputText: this.inputText });
                await this.sendSavedCases();
                await this.runParse();
            },
            parse: async () => {
                await this.applyParseMessage(msg);
            },
            openInputInEditor: () => this.inputLink.openInEditor(this.inputText),
            linkInputFile: () => this.inputLink.linkFromDialog(),
            unlinkInput: () => this.handleUnlink(),
            selectInputOffsets: () => this.inputLink.selectOffsets(msg.startOffset, msg.endOffset),
            focusError: () => this.inputLink.focusError(this.lastResponse?.error),
            setViewOptions: () => this.applyViewOptions(msg),
            toggleCollapse: () => this.toggleCollapse(msg.nodeId),
            selectAmbigBranch: () => this.selectAmbigBranch(msg.ambigId, msg.ambigIndex),
            navigateToRange: () => navigateToLarkLocation(msg.uri, msg.line, msg.character, true),
            promptSaveCase: () => this.handlePromptSaveCase(msg.testCaseId),
            saveCase: () => this.handleSaveCase(msg.testCase),
            deleteCase: () => this.handleDeleteCase(msg.testCaseId),
            runAllCases: () => this.runAllSavedCases(),
            exportSvg: () => this.exportTree('svg'),
            exportJson: () => this.exportTree('json'),
            exportDot: () => this.exportTree('dot')
        };
        await actions[msg.type]?.();
    }

    private async applyParseMessage(msg: IPlaygroundMessage): Promise<void> {
        const prevInput = this.inputText;
        this.updateConfigFromMessage(msg);
        if (this.inputLink.getLinkedUri() && typeof msg.inputText === 'string' && msg.inputText !== prevInput) {
            await this.inputLink.replaceText(msg.inputText);
        }
        await this.runParse();
    }

    private async handleUnlink(): Promise<void> {
        const preserved = await this.inputLink.unlink();
        if (preserved !== undefined) {
            this.inputText = preserved;
            await this.panel.webview.postMessage({ type: 'setInput', inputText: preserved });
        }
    }

    private async applyViewOptions(msg: IPlaygroundMessage): Promise<void> {
        if (msg.layoutMode === 'compact' || msg.layoutMode === 'cluster') {
            this.layoutMode = msg.layoutMode;
        }
        if (msg.orientation === 'vertical' || msg.orientation === 'horizontal') {
            this.orientation = msg.orientation;
        }
        if (typeof msg.showAllAmbigBranches === 'boolean') {
            this.showAllAmbigBranches = msg.showAllAmbigBranches;
        }
        await this.panel.webview.postMessage({ type: 'treeUpdate', treeSvg: this.renderTreeSvg() });
    }

    private async toggleCollapse(nodeId: string | undefined): Promise<void> {
        if (typeof nodeId !== 'string') {
            return;
        }
        if (this.collapsedIds.has(nodeId)) {
            this.collapsedIds.delete(nodeId);
        } else {
            this.collapsedIds.add(nodeId);
        }
        await this.panel.webview.postMessage({ type: 'treeUpdate', treeSvg: this.renderTreeSvg() });
    }

    private async selectAmbigBranch(ambigId: string | undefined, ambigIndex: number | undefined): Promise<void> {
        if (typeof ambigId === 'string' && typeof ambigIndex === 'number') {
            this.selectedAmbigBranches[ambigId] = Math.max(0, Math.floor(ambigIndex));
            await this.panel.webview.postMessage({ type: 'treeUpdate', treeSvg: this.renderTreeSvg() });
        }
    }

    private updateConfigFromMessage(msg: IPlaygroundMessage): void {
        if (typeof msg.inputText === 'string') {
            this.inputText = msg.inputText;
        }
        if (typeof msg.startRule === 'string' && msg.startRule) {
            this.startRule = msg.startRule;
        }
        if (msg.parser === 'earley' || msg.parser === 'lalr') {
            this.parser = msg.parser;
        }
        if (typeof msg.lexer === 'string') {
            this.lexer = msg.lexer;
        }
        if (msg.ambiguity === 'resolve' || msg.ambiguity === 'explicit') {
            this.ambiguity = msg.ambiguity;
        }
        if (typeof msg.keepAllTokens === 'boolean') {
            this.keepAllTokens = msg.keepAllTokens;
        }
        if (typeof msg.maybePlaceholders === 'boolean') {
            this.maybePlaceholders = msg.maybePlaceholders;
        }
    }

    private async handlePromptSaveCase(testCaseId: string | undefined): Promise<void> {
        const paths = this.getWorkspaceAndGrammarPath();
        if (!paths) {
            return;
        }
        const existing = testCaseId ? loadTestCases(paths.root, paths.grammarPath).find((c) => c.id === testCaseId) : undefined;
        const name = await vscode.window.showInputBox({ prompt: 'Enter a name for this test case', value: existing?.name ?? '' });
        if (name && name.trim()) {
            await this.handleSaveCase({ id: existing?.id, name: name.trim() });
        }
    }

    private async handleSaveCase(raw: Partial<ILarkSavedTestCase> | undefined): Promise<void> {
        const paths = this.getWorkspaceAndGrammarPath();
        if (!paths || !raw?.name?.trim()) {
            return;
        }
        const entry: ILarkSavedTestCase = { id: raw.id?.trim() ? raw.id.trim() : `case-${Date.now()}`, name: raw.name.trim(), startRule: this.startRule ?? 'start', parser: this.parser, lexer: this.lexer, ambiguity: this.ambiguity, keepAllTokens: this.keepAllTokens, maybePlaceholders: this.maybePlaceholders, input: this.inputText, expectedOk: this.lastResponse?.ok ?? true };
        await this.panel.webview.postMessage({ type: 'cases', cases: upsertTestCase(paths.root, paths.grammarPath, entry) });
    }

    private async handleDeleteCase(testCaseId: string | undefined): Promise<void> {
        const paths = this.getWorkspaceAndGrammarPath();
        if (paths && testCaseId) {
            await this.panel.webview.postMessage({ type: 'cases', cases: deleteTestCase(paths.root, paths.grammarPath, testCaseId) });
        }
    }

    private async exportTree(format: 'svg' | 'json' | 'dot'): Promise<void> {
        const tree = this.lastResponse?.parseTree;
        if (!tree) {
            return;
        }
        if (format === 'svg') {
            await saveExportedContent('parse-tree.svg', { SVG: ['svg'] }, this.renderTreeSvg());
        } else if (format === 'json') {
            await saveExportedContent('parse-tree.json', { JSON: ['json'] }, exportParseTreeJson(tree));
        } else {
            await saveExportedContent('parse-tree.dot', { 'Graphviz DOT': ['dot'] }, exportParseTreeDot(tree, { orientation: this.orientation, collapsedIds: this.collapsedIds, selectedAmbigBranches: this.selectedAmbigBranches, showAllAmbigBranches: this.showAllAmbigBranches }));
        }
    }

    public dispose(): void {
        PlaygroundPanel.currentPanel = undefined;
        if (this.debounceTimer) {
            clearTimeout(this.debounceTimer);
        }
        for (const d of this.disposables) {
            d.dispose();
        }
        this.disposables.length = 0;
    }
}
