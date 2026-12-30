import * as path from 'path';
import * as vscode from 'vscode';
import { formatPytestParametrize } from '../codegen/codegenHelpers';
import type {
    ILarkGeneratedSentence,
    ILarkGenerateSentencesOptions,
    ILarkGenerateSentencesResponse
} from '../codegen/types';
import { LarkClient } from '../language-server';
import {
    buildSentenceTestCase,
    clampSentenceOptions,
    extractNonTemplateRuleNames,
    type ISymbolLike
} from '../visualization/sentenceHelpers';
import { upsertTestCase } from '../visualization/testCaseStore';
import {
    createWebviewPanel,
    getWorkspaceRootForUri,
    resolveActiveLarkDocument,
    saveExportedContent,
    SHARED_WEBVIEW_CSS
} from './panelHelpers';
import { PlaygroundPanel } from './PlaygroundPanel';

interface ISentenceMessage {
    type: string;
    options?: Partial<ILarkGenerateSentencesOptions>;
    index?: number;
    text?: string;
}

const SENTENCE_STYLES = `${SHARED_WEBVIEW_CSS}
.sg-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; padding: 10px 12px; border-bottom: 1px solid var(--vscode-panel-border, #cbd5e1); background: var(--vscode-editorWidget-background); }
.sg-field { display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; }
.sg-field input, .sg-field select { min-width: 72px; }
.sg-field input[aria-invalid="true"] { outline: 1px solid var(--vscode-inputValidation-errorBorder, #dc2626); }
.sg-field-seed input { width: 104px; }
.sg-check { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; padding-bottom: 4px; }
.sg-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--vscode-panel-border, #cbd5e1); background: var(--vscode-sideBar-background, var(--vscode-editor-background)); }
.sg-live { font-size: 11.5px; color: var(--vscode-descriptionForeground); margin-inline-start: auto; }
.sg-meta { padding: 6px 12px; font-size: 11.5px; color: var(--vscode-descriptionForeground); border-bottom: 1px solid var(--vscode-panel-border, #e2e8f0); }
.sg-warnings { margin: 8px 12px 0; padding: 8px 10px; border-radius: 4px; border: 1px solid var(--vscode-inputValidation-warningBorder, #d97706); background: var(--vscode-inputValidation-warningBackground, rgba(217, 119, 6, 0.12)); font-size: 12px; }
.sg-warnings[hidden] { display: none; }
.sg-list { list-style: none; margin: 0; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; overflow: auto; flex: 1 1 auto; }
.sg-card { display: flex; flex-direction: column; gap: 6px; padding: 9px 10px; border-radius: 6px; border: 1px solid var(--vscode-panel-border, #cbd5e1); background: var(--vscode-editor-background); }
.sg-card-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.sg-index { font-weight: 600; font-size: 11.5px; color: var(--vscode-descriptionForeground); }
.sg-chip { display: inline-block; padding: 1px 6px; border-radius: 10px; font-size: 11px; font-family: ui-monospace, monospace; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
.sg-actions { display: inline-flex; gap: 6px; margin-inline-start: auto; }
.sg-actions button { min-inline-size: 24px; min-block-size: 24px; padding: 3px 8px; font-size: 11.5px; }
.sg-code { margin: 0; padding: 6px 8px; border-radius: 4px; background: var(--vscode-textCodeBlock-background, rgba(128, 128, 128, 0.1)); font-family: var(--vscode-editor-font-family, monospace); font-size: 12px; white-space: pre-wrap; word-break: break-word; }
.sg-empty { color: var(--vscode-descriptionForeground); font-style: italic; }
.sg-status-error { color: var(--vscode-errorForeground, #dc2626); }
.alert-banner[hidden] { display: none; }`;

function buildSentenceBody(): string {
    return `<form id="sg-form" class="sg-form" aria-label="Sample sentence parameters" novalidate>
  <div class="sg-field">
    <label for="sg-start">Start Rule</label>
    <select id="sg-start" name="startRule"></select>
  </div>
  <div class="sg-field">
    <label for="sg-count">Count</label>
    <input id="sg-count" name="count" type="number" min="1" max="100" value="10" inputmode="numeric" />
  </div>
  <div class="sg-field">
    <label for="sg-depth">Max Depth</label>
    <input id="sg-depth" name="maxDepth" type="number" min="1" max="60" value="15" inputmode="numeric" />
  </div>
  <div class="sg-field">
    <label for="sg-repeat">Max Repeat</label>
    <input id="sg-repeat" name="maxRepeat" type="number" min="1" max="10" value="3" inputmode="numeric" />
  </div>
  <div class="sg-field">
    <label for="sg-convergence">Convergence</label>
    <input id="sg-convergence" name="convergenceFactor" type="number" min="0.1" max="1" step="0.05" value="0.6" inputmode="decimal" />
  </div>
  <div class="sg-field sg-field-seed">
    <label for="sg-seed">Seed</label>
    <input id="sg-seed" name="seed" type="text" inputmode="numeric" pattern="-?[0-9]*" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" aria-describedby="sg-live-status" placeholder="Random" />
  </div>
  <label class="sg-check" for="sg-ascii">
    <input id="sg-ascii" name="asciiOnly" type="checkbox" checked />
    <span>ASCII only</span>
  </label>
  <button id="sg-submit" class="primary" type="submit">Generate</button>
</form>
<div class="sg-toolbar" role="toolbar" aria-label="Export generated sentences">
  <button id="sg-copy-all" type="button">Copy All</button>
  <button id="sg-copy-pytest" type="button">Copy as Pytest</button>
  <button id="sg-export-json" type="button">Export JSON</button>
  <span id="sg-live-status" class="sg-live" role="status" aria-live="polite"></span>
</div>
<div id="sg-meta" class="sg-meta">Ready to generate sample sentences.</div>
<div id="sg-warnings" class="sg-warnings" hidden></div>
<div id="sg-error" class="alert-banner" role="alert" hidden></div>
<ul id="sg-list" class="sg-list" aria-label="Generated sample sentences"></ul>`;
}

export class SentenceGeneratorPanel {
    public static currentPanel: SentenceGeneratorPanel | undefined;

    private readonly panel: vscode.WebviewPanel;
    private readonly disposables: vscode.Disposable[] = [];
    private currentUri: vscode.Uri | undefined;
    private startRule: string | undefined;
    private lastResponse: ILarkGenerateSentencesResponse | undefined;
    private announceToggle = false;
    private disposed = false;

    private constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly client: LarkClient,
        grammarUri?: vscode.Uri,
        startRule?: string,
        private readonly onTestCaseSaved?: (grammarUri: vscode.Uri) => void
    ) {
        this.currentUri = grammarUri;
        this.startRule = startRule;
        this.panel = createWebviewPanel(
            extensionUri,
            'larkSentenceGenerator',
            'Lark Sample Sentence Generator',
            'sentences.js',
            SENTENCE_STYLES,
            buildSentenceBody()
        );
        this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
        this.panel.webview.onDidReceiveMessage(
            (message: ISentenceMessage) => void this.handleMessage(message),
            null,
            this.disposables
        );
    }

    public static show(
        extensionUri: vscode.Uri,
        client: LarkClient,
        explicitUri?: string | vscode.Uri,
        startRule?: string,
        onTestCaseSaved?: (grammarUri: vscode.Uri) => void
    ): SentenceGeneratorPanel {
        const doc = resolveActiveLarkDocument(explicitUri);
        const grammarUri = doc?.uri;

        if (SentenceGeneratorPanel.currentPanel) {
            const existing = SentenceGeneratorPanel.currentPanel;
            if (grammarUri) {
                existing.currentUri = grammarUri;
            }
            if (startRule !== undefined) {
                existing.startRule = startRule;
            }
            existing.panel.reveal(vscode.ViewColumn.Beside);
            void existing.runGenerate({ startRule: existing.startRule });
            return existing;
        }

        const created = new SentenceGeneratorPanel(
            extensionUri,
            client,
            grammarUri,
            startRule,
            onTestCaseSaved
        );
        SentenceGeneratorPanel.currentPanel = created;
        return created;
    }

    public async runGenerate(
        rawOptions: Partial<ILarkGenerateSentencesOptions>
    ): Promise<ILarkGenerateSentencesResponse | undefined> {
        const uri = this.currentUri ?? resolveActiveLarkDocument()?.uri;
        if (!uri) {
            if (!this.disposed) {
                void this.panel.webview.postMessage({
                    type: 'error',
                    message: 'Open a .lark grammar file to generate sample sentences.'
                });
            }
            return undefined;
        }

        this.currentUri = uri;
        const clamped = clampSentenceOptions({
            ...rawOptions,
            startRule: rawOptions.startRule ?? this.startRule
        });
        this.startRule = clamped.startRule;

        const res = await this.client.generateSentences(uri.toString(), clamped);
        if (this.disposed) {
            return res;
        }
        if (!res) {
            await this.postNoResponseError(uri);
            return undefined;
        }

        const effectiveRes =
            res.availableStartRules.length > 0
                ? res
                : { ...res, availableStartRules: await this.resolveFallbackStartRules(uri) };
        if (this.disposed) {
            return effectiveRes;
        }
        this.lastResponse = effectiveRes;
        this.startRule = effectiveRes.startRule || this.startRule;
        void this.panel.webview.postMessage({ type: 'results', data: effectiveRes });
        return effectiveRes;
    }

    private async postNoResponseError(uri: vscode.Uri): Promise<void> {
        const fallbackRules = await this.resolveFallbackStartRules(uri);
        if (this.disposed) {
            return;
        }
        void this.panel.webview.postMessage({
            type: 'error',
            message: 'Language server returned no response for lark/generateSentences.',
            availableStartRules: fallbackRules,
            startRule: this.startRule ?? fallbackRules[0] ?? ''
        });
    }

    private async resolveFallbackStartRules(uri: vscode.Uri): Promise<string[]> {
        try {
            const symbols = await vscode.commands.executeCommand<readonly ISymbolLike[]>(
                'vscode.executeDocumentSymbolProvider',
                uri
            );
            return extractNonTemplateRuleNames(symbols);
        } catch {
            return [];
        }
    }

    private postNotice(text: string): void {
        if (this.disposed) {
            return;
        }
        this.announceToggle = !this.announceToggle;
        const suffix = this.announceToggle ? '' : '\u00A0';
        void this.panel.webview.postMessage({ type: 'notice', message: `${text}${suffix}` });
    }

    private async handleMessage(message: ISentenceMessage): Promise<void> {
        switch (message.type) {
            case 'ready':
                await this.runGenerate({ startRule: this.startRule });
                break;
            case 'generate':
                await this.runGenerate(message.options ?? {});
                break;
            case 'sendToPlayground':
                this.handleSendToPlayground(message.text);
                break;
            case 'saveAsTestCase':
                this.handleSaveAsTestCase(message.index);
                break;
            case 'copyText':
                await this.handleCopyText(message.text);
                break;
            case 'copyAll':
                await this.handleCopyAll();
                break;
            case 'copyPytest':
                await this.handleCopyPytest();
                break;
            case 'exportJson':
                await this.handleExportJson();
                break;
            default:
                break;
        }
    }

    private handleSendToPlayground(text?: string): void {
        if (!this.currentUri || typeof text !== 'string') {
            return;
        }
        const effectiveStart = this.lastResponse?.startRule || this.startRule;
        PlaygroundPanel.show(
            this.extensionUri,
            this.client,
            this.currentUri,
            effectiveStart,
            text,
            this.onTestCaseSaved
        );
        this.postNotice('Opened sentence in Live Playground.');
    }

    private handleSaveAsTestCase(index?: number): void {
        const sentences = this.lastResponse?.sentences ?? [];
        if (typeof index !== 'number' || index < 0 || index >= sentences.length) {
            return;
        }
        const grammarUri = this.currentUri;
        const workspaceRoot = getWorkspaceRootForUri(grammarUri);
        if (!grammarUri || !workspaceRoot) {
            this.postNotice('Open a workspace folder to save test cases.');
            return;
        }
        const sentence: ILarkGeneratedSentence = sentences[index];
        const effectiveStart = this.lastResponse?.startRule || this.startRule || 'start';
        const testCase = buildSentenceTestCase(sentence, effectiveStart, index);
        upsertTestCase(workspaceRoot, grammarUri.fsPath, testCase);
        this.onTestCaseSaved?.(grammarUri);
        this.postNotice(`Saved "${testCase.name}" to Test Explorer.`);
    }

    private async handleCopyText(text?: string): Promise<void> {
        if (typeof text !== 'string') {
            return;
        }
        await vscode.env.clipboard.writeText(text);
        this.postNotice('Copied sentence to clipboard.');
    }

    private async handleCopyAll(): Promise<void> {
        const sentences = this.lastResponse?.sentences ?? [];
        if (sentences.length === 0) {
            this.postNotice('No sentences to copy.');
            return;
        }
        await vscode.env.clipboard.writeText(sentences.map((s) => s.text).join('\n'));
        this.postNotice(`Copied ${sentences.length} sentences to clipboard.`);
    }

    private async handleCopyPytest(): Promise<void> {
        const sentences = this.lastResponse?.sentences ?? [];
        if (sentences.length === 0) {
            this.postNotice('No sentences to export.');
            return;
        }
        const snippet = formatPytestParametrize(
            this.lastResponse?.startRule || this.startRule || 'start',
            sentences
        );
        await vscode.env.clipboard.writeText(snippet);
        this.postNotice('Copied pytest parametrize block to clipboard.');
    }

    private async handleExportJson(): Promise<void> {
        if (!this.lastResponse) {
            this.postNotice('No sentences to export.');
            return;
        }
        const stem = this.currentUri
            ? path.basename(this.currentUri.fsPath, path.extname(this.currentUri.fsPath))
            : 'grammar';
        await saveExportedContent(
            `${stem}_sentences.json`,
            { JSON: ['json'] },
            `${JSON.stringify(this.lastResponse, null, 2)}\n`
        );
    }

    public dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        if (SentenceGeneratorPanel.currentPanel === this) {
            SentenceGeneratorPanel.currentPanel = undefined;
        }
        for (const d of this.disposables) {
            d.dispose();
        }
        this.disposables.length = 0;
        this.panel.dispose();
    }
}
