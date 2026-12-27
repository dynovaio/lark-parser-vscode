import * as vscode from 'vscode';
import { LarkClient } from '../language-server';
import {
    exportParseTreeDot,
    exportParseTreeJson,
    renderParseTreeSvg
} from '../visualization/parseTreeRenderer';
import {
    deleteTestCase,
    loadTestCases,
    upsertTestCase
} from '../visualization/testCaseStore';
import type {
    ILarkParsePreviewResponse,
    ILarkSavedTestCase
} from '../visualization/types';
import {
    createWebviewPanel,
    getWorkspaceRootForUri,
    navigateToLarkLocation,
    resolveActiveLarkDocument,
    saveExportedContent,
    SHARED_WEBVIEW_CSS
} from './panelHelpers';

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
    testCase?: Partial<ILarkSavedTestCase>;
    testCaseId?: string;
    uri?: string;
    line?: number;
    character?: number;
}

export class PlaygroundPanel implements vscode.Disposable {
    public static currentPanel: PlaygroundPanel | undefined;

    private readonly panel: vscode.WebviewPanel;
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
        startRule?: string
    ) {
        this.currentUri = uri;
        this.startRule = startRule;

        const debounceMs = vscode.workspace
            .getConfiguration('lark')
            .get<number>('playground.debounce', 150);

        const styles = `${SHARED_WEBVIEW_CSS}
.pg-body { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow: hidden; }
.pg-input-pane { padding: 10px 12px; border-bottom: 1px solid var(--vscode-panel-border, #cbd5e1); background: var(--vscode-editorWidget-background); }
.pg-input-header { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.pg-textarea { width: 100%; min-height: 76px; max-height: 220px; resize: vertical; font-family: var(--vscode-editor-font-family, monospace); padding: 6px 8px; }
.pg-error-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.chip { display: inline-block; padding: 1px 6px; border-radius: 10px; font-size: 11px; font-family: ui-monospace, monospace; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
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
.pretty-pre { margin: 0; padding: 12px; font-family: var(--vscode-editor-font-family, monospace); font-size: 12px; white-space: pre; overflow: auto; }
.pg-cases { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 6px; }
.pg-case-results { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; font-size: 11px; }
.case-pass { color: #16a34a; }
.case-fail { color: #dc2626; }`;

        const body = `
<div class="toolbar" role="toolbar" aria-label="Playground parser configuration">
  <label for="pg-start">Start</label>
  <select id="pg-start" aria-label="Start rule"></select>
  <label for="pg-parser">Parser</label>
  <select id="pg-parser">
    <option value="earley">earley</option>
    <option value="lalr">lalr</option>
  </select>
  <label for="pg-lexer">Lexer</label>
  <select id="pg-lexer">
    <option value="auto">auto</option>
    <option value="contextual">contextual</option>
    <option value="basic">basic</option>
    <option value="dynamic">dynamic</option>
    <option value="dynamic_complete">dynamic_complete</option>
  </select>
  <label for="pg-ambiguity">Ambiguity</label>
  <select id="pg-ambiguity">
    <option value="resolve">resolve</option>
    <option value="explicit">explicit</option>
  </select>
  <label class="toggle-label"><input id="pg-keep-tokens" type="checkbox" /> keep_all_tokens</label>
  <label class="toggle-label"><input id="pg-placeholders" type="checkbox" /> maybe_placeholders</label>
  <span class="spacer"></span>
  <span id="pg-status" class="status-text" aria-live="polite">Debounce ${debounceMs}ms</span>
</div>
<div class="pg-body">
  <section class="pg-input-pane" aria-label="Test input">
    <div class="pg-input-header">
      <label for="pg-input">Test Input</label>
      <span class="spacer"></span>
      <button id="pg-run" class="primary" type="button">Parse Now</button>
    </div>
    <textarea id="pg-input" class="pg-textarea" spellcheck="false" placeholder="Type sample input to parse against the active grammar..."></textarea>
    <div class="pg-cases">
      <label for="pg-case-select">Saved Cases</label>
      <select id="pg-case-select"><option value="">(none)</option></select>
      <input id="pg-case-name" type="text" placeholder="Case name..." aria-label="Test case name" />
      <button id="pg-case-save" type="button">Save Case</button>
      <button id="pg-case-delete" type="button">Delete</button>
      <button id="pg-case-run-all" type="button">Run All</button>
    </div>
    <div id="pg-case-results" class="pg-case-results" aria-live="polite"></div>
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
      <div class="toolbar">
        <label for="pg-layout">Layout</label>
        <select id="pg-layout">
          <option value="compact">Compact</option>
          <option value="cluster">Cluster</option>
        </select>
        <label for="pg-orient">Orientation</label>
        <select id="pg-orient">
          <option value="vertical">Vertical</option>
          <option value="horizontal">Horizontal</option>
        </select>
        <label class="toggle-label"><input id="pg-show-all-ambig" type="checkbox" /> Compare all _ambig</label>
        <span class="spacer"></span>
        <button id="pg-zoom-out" type="button" aria-label="Zoom out">-</button>
        <button id="pg-zoom-reset" type="button">Fit</button>
        <button id="pg-zoom-in" type="button" aria-label="Zoom in">+</button>
        <button id="pg-export-svg" type="button">Export SVG</button>
        <button id="pg-export-json" type="button">Export JSON</button>
        <button id="pg-export-dot" type="button">Export DOT</button>
      </div>
      <main id="pg-tree-stage" class="canvas-stage" aria-live="polite"></main>
    </div>
    <div id="panel-tokens" class="pg-tabpanel" role="tabpanel" aria-labelledby="tab-tokens" hidden>
      <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="tokens-caption">
        <table>
          <caption id="tokens-caption">Token Stream</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Type</th>
              <th scope="col">Value</th>
              <th scope="col">Line:Col</th>
              <th scope="col">Offsets</th>
            </tr>
          </thead>
          <tbody id="pg-tokens-body"></tbody>
        </table>
      </div>
    </div>
    <div id="panel-pretty" class="pg-tabpanel" role="tabpanel" aria-labelledby="tab-pretty" hidden>
      <div class="toolbar">
        <button id="pg-copy-pretty" type="button">Copy Pretty Text</button>
      </div>
      <pre id="pg-pretty-pre" class="pretty-pre"></pre>
    </div>
  </div>
</div>`;

        this.panel = createWebviewPanel(
            this.extensionUri,
            'larkLivePlayground',
            'Lark Live Playground',
            'playground.js',
            styles,
            body
        );
        this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
        this.panel.webview.onDidReceiveMessage(
            (message: IPlaygroundMessage) => void this.handleMessage(message),
            null,
            this.disposables
        );
        this.disposables.push(
            vscode.workspace.onDidChangeTextDocument((event) => {
                if (event.document.languageId === 'lark' && event.document.uri.toString() === this.currentUri) {
                    this.scheduleRun();
                }
            })
        );
    }

    public static show(
        extensionUri: vscode.Uri,
        client: LarkClient,
        explicitUri?: string | vscode.Uri,
        explicitRuleName?: string
    ): PlaygroundPanel {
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
            void panel.sendSavedCases();
            void panel.runParse();
            return panel;
        }

        const created = new PlaygroundPanel(extensionUri, client, docUri, explicitRuleName);
        PlaygroundPanel.currentPanel = created;
        return created;
    }

    public getPanel(): vscode.WebviewPanel {
        return this.panel;
    }

    private scheduleRun(): void {
        if (this.debounceTimer) {
            clearTimeout(this.debounceTimer);
        }
        const delay = vscode.workspace
            .getConfiguration('lark')
            .get<number>('playground.debounce', 150);
        this.debounceTimer = setTimeout(() => {
            void this.runParse();
        }, delay);
    }

    private getWorkspaceAndGrammarPath(): { root: string; grammarPath: string } | undefined {
        if (!this.currentUri) {
            return undefined;
        }
        const uri = vscode.Uri.parse(this.currentUri);
        if (uri.scheme !== 'file') {
            return undefined;
        }
        const root = getWorkspaceRootForUri(uri);
        if (!root) {
            return undefined;
        }
        return { root, grammarPath: uri.fsPath };
    }

    private async sendSavedCases(): Promise<void> {
        const paths = this.getWorkspaceAndGrammarPath();
        const cases = paths ? loadTestCases(paths.root, paths.grammarPath) : [];
        await this.panel.webview.postMessage({ type: 'cases', cases });
    }

    private renderTreeSvg(): string {
        const tree = this.lastResponse?.parseTree;
        if (!tree) {
            return '';
        }
        return renderParseTreeSvg(tree, {
            layoutMode: this.layoutMode,
            orientation: this.orientation,
            collapsedIds: this.collapsedIds,
            selectedAmbigBranches: this.selectedAmbigBranches,
            showAllAmbigBranches: this.showAllAmbigBranches
        });
    }

    public async runParse(): Promise<void> {
        if (!this.currentUri) {
            await this.panel.webview.postMessage({
                type: 'result',
                ok: false,
                error: { message: 'Open a .lark grammar file to use the Live Playground.', expected: [], line: 0, character: 0, offset: 0, length: 0, context: '' }
            });
            return;
        }

        const response = await this.client.getParsePreview(this.currentUri, {
            inputText: this.inputText,
            startRule: this.startRule,
            parser: this.parser,
            lexer: this.lexer,
            ambiguity: this.ambiguity,
            keepAllTokens: this.keepAllTokens,
            maybePlaceholders: this.maybePlaceholders
        });
        this.lastResponse = response;
        this.collapsedIds.clear();

        const treeSvg = response?.parseTree ? this.renderTreeSvg() : '';
        await this.panel.webview.postMessage({
            type: 'result',
            ok: response?.ok ?? false,
            startRule: response?.startRule ?? this.startRule ?? '',
            availableStartRules: response?.availableStartRules ?? [],
            warnings: response?.warnings ?? [],
            cacheHit: response?.cacheHit ?? false,
            tokens: response?.tokens ?? [],
            treeSvg,
            prettyText: response?.prettyText ?? '',
            treeTruncated: response?.treeTruncated ?? false,
            error: response?.error ?? null
        });
    }

    private async rerenderTreeOnly(): Promise<void> {
        await this.panel.webview.postMessage({
            type: 'treeUpdate',
            treeSvg: this.renderTreeSvg()
        });
    }

    private async runAllSavedCases(): Promise<void> {
        const paths = this.getWorkspaceAndGrammarPath();
        if (!paths || !this.currentUri) {
            return;
        }
        const cases = loadTestCases(paths.root, paths.grammarPath);
        const results: Array<{ id: string; name: string; pass: boolean; detail: string }> = [];
        for (const tc of cases) {
            const res = await this.client.getParsePreview(this.currentUri, {
                inputText: tc.input,
                startRule: tc.startRule,
                parser: tc.parser,
                lexer: tc.lexer,
                ambiguity: tc.ambiguity,
                keepAllTokens: tc.keepAllTokens,
                maybePlaceholders: tc.maybePlaceholders
            });
            const actualOk = Boolean(res?.ok);
            const expectedOk = tc.expectedOk ?? true;
            results.push({
                id: tc.id,
                name: tc.name,
                pass: actualOk === expectedOk,
                detail: actualOk ? 'ok' : res?.error?.kind ?? 'error'
            });
        }
        await this.panel.webview.postMessage({ type: 'caseResults', results });
    }

    private async handleMessage(msg: IPlaygroundMessage): Promise<void> {
        switch (msg.type) {
            case 'ready':
                await this.sendSavedCases();
                await this.runParse();
                return;
            case 'parse':
                this.updateConfigFromMessage(msg);
                await this.runParse();
                return;
            case 'setViewOptions':
                if (msg.layoutMode === 'compact' || msg.layoutMode === 'cluster') {
                    this.layoutMode = msg.layoutMode;
                }
                if (msg.orientation === 'vertical' || msg.orientation === 'horizontal') {
                    this.orientation = msg.orientation;
                }
                if (typeof msg.showAllAmbigBranches === 'boolean') {
                    this.showAllAmbigBranches = msg.showAllAmbigBranches;
                }
                await this.rerenderTreeOnly();
                return;
            case 'toggleCollapse':
                if (typeof msg.nodeId === 'string') {
                    if (this.collapsedIds.has(msg.nodeId)) {
                        this.collapsedIds.delete(msg.nodeId);
                    } else {
                        this.collapsedIds.add(msg.nodeId);
                    }
                    await this.rerenderTreeOnly();
                }
                return;
            case 'selectAmbigBranch':
                if (typeof msg.ambigId === 'string' && typeof msg.ambigIndex === 'number') {
                    this.selectedAmbigBranches[msg.ambigId] = Math.max(0, Math.floor(msg.ambigIndex));
                    await this.rerenderTreeOnly();
                }
                return;
            case 'navigateToRange':
                await navigateToLarkLocation(msg.uri, msg.line, msg.character, true);
                return;
            case 'saveCase':
                await this.handleSaveCase(msg.testCase);
                return;
            case 'deleteCase':
                await this.handleDeleteCase(msg.testCaseId);
                return;
            case 'runAllCases':
                await this.runAllSavedCases();
                return;
            case 'exportSvg':
                await this.exportTree('svg');
                return;
            case 'exportJson':
                await this.exportTree('json');
                return;
            case 'exportDot':
                await this.exportTree('dot');
                return;
            default:
                return;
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

    private async handleSaveCase(raw: Partial<ILarkSavedTestCase> | undefined): Promise<void> {
        const paths = this.getWorkspaceAndGrammarPath();
        if (!paths || !raw?.name?.trim()) {
            return;
        }
        const entry: ILarkSavedTestCase = {
            id: raw.id && raw.id.trim() ? raw.id.trim() : `case-${Date.now()}`,
            name: raw.name.trim(),
            startRule: this.startRule ?? 'start',
            parser: this.parser,
            lexer: this.lexer,
            ambiguity: this.ambiguity,
            keepAllTokens: this.keepAllTokens,
            maybePlaceholders: this.maybePlaceholders,
            input: this.inputText,
            expectedOk: this.lastResponse?.ok ?? true
        };
        const cases = upsertTestCase(paths.root, paths.grammarPath, entry);
        await this.panel.webview.postMessage({ type: 'cases', cases });
    }

    private async handleDeleteCase(testCaseId: string | undefined): Promise<void> {
        const paths = this.getWorkspaceAndGrammarPath();
        if (!paths || !testCaseId) {
            return;
        }
        const cases = deleteTestCase(paths.root, paths.grammarPath, testCaseId);
        await this.panel.webview.postMessage({ type: 'cases', cases });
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
            await saveExportedContent(
                'parse-tree.dot',
                { 'Graphviz DOT': ['dot'] },
                exportParseTreeDot(tree, {
                    orientation: this.orientation,
                    collapsedIds: this.collapsedIds,
                    selectedAmbigBranches: this.selectedAmbigBranches,
                    showAllAmbigBranches: this.showAllAmbigBranches
                })
            );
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
