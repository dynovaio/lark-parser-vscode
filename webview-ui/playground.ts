import {
    attachZoomController,
    createEl,
    getVsCodeApi,
    mountSvg,
    onActivateKey,
    wireAccessibleTabs,
    wireDisclosurePopover
} from './shared';

interface ITokenPayload {
    type: string;
    value: string;
    range: { start: { line: number; character: number } };
    startOffset: number;
    endOffset: number;
    grammarLocation: { uri: string; range: { start: { line: number; character: number } } } | null;
}

interface IErrorPayload {
    message: string;
    line: number;
    character: number;
    offset: number;
    length: number;
    expected: string[];
    context: string;
}

const vscode = getVsCodeApi();
const sourcePill = document.getElementById('pg-source-pill')!;
const openEditorBtn = document.getElementById('pg-open-editor') as HTMLButtonElement;
const unlinkBtn = document.getElementById('pg-unlink-input') as HTMLButtonElement;
const inlinePane = document.getElementById('pg-inline-pane')!;
const startSelect = document.getElementById('pg-start') as HTMLSelectElement;
const earleyBtn = document.getElementById('pg-parser-earley') as HTMLButtonElement;
const lalrBtn = document.getElementById('pg-parser-lalr') as HTMLButtonElement;
const lexerSelect = document.getElementById('pg-lexer') as HTMLSelectElement;
const ambiguitySelect = document.getElementById('pg-ambiguity') as HTMLSelectElement;
const keepTokensChk = document.getElementById('pg-keep-tokens') as HTMLInputElement;
const placeholdersChk = document.getElementById('pg-placeholders') as HTMLInputElement;
const inputEl = document.getElementById('pg-input') as HTMLTextAreaElement;
const statusEl = document.getElementById('pg-status')!;
const warningsEl = document.getElementById('pg-warnings')!;
const errorEl = document.getElementById('pg-error')!;
const treeStage = document.getElementById('pg-tree-stage')!;
const tokensBody = document.getElementById('pg-tokens-body')!;
const prettyPre = document.getElementById('pg-pretty-pre')!;
const layoutSelect = document.getElementById('pg-layout') as HTMLSelectElement;
const orientSelect = document.getElementById('pg-orient') as HTMLSelectElement;
const ambigWrap = document.getElementById('pg-ambig-wrap')!;
const showAllAmbigChk = document.getElementById('pg-show-all-ambig') as HTMLInputElement;
const zoomPctEl = document.getElementById('pg-zoom-pct')!;

const zoom = attachZoomController(treeStage, (scale) => {
    zoomPctEl.textContent = `${Math.round(scale * 100)}%`;
});
wireDisclosurePopover(document.getElementById('pg-options-btn'), document.getElementById('pg-options-panel'));
const closeExportMenu = wireDisclosurePopover(document.getElementById('pg-export-btn'), document.getElementById('pg-export-menu'));
wireAccessibleTabs(document.querySelector('[role="tablist"]')!, () => undefined);

let activeParser: 'earley' | 'lalr' = 'earley';
let isLinked = false;
let debounceHandle: number | undefined;

function setParserMode(mode: 'earley' | 'lalr'): void {
    activeParser = mode;
    earleyBtn.setAttribute('aria-checked', mode === 'earley' ? 'true' : 'false');
    lalrBtn.setAttribute('aria-checked', mode === 'lalr' ? 'true' : 'false');
}

function postParse(): void {
    vscode.postMessage({
        type: 'parse',
        inputText: isLinked ? undefined : inputEl.value,
        startRule: startSelect.value || undefined,
        parser: activeParser,
        lexer: lexerSelect.value,
        ambiguity: ambiguitySelect.value,
        keepAllTokens: keepTokensChk.checked,
        maybePlaceholders: placeholdersChk.checked
    });
}

function scheduleParse(): void {
    if (debounceHandle !== undefined) {
        window.clearTimeout(debounceHandle);
    }
    const rawDelay = Number(inputEl.dataset.debounceMs ?? '150');
    const delay = Number.isFinite(rawDelay) && rawDelay >= 0 ? rawDelay : 150;
    debounceHandle = window.setTimeout(postParse, delay);
}

function highlightInputOffsets(startOffset?: number, endOffset?: number): void {
    if (startOffset === undefined || Number.isNaN(startOffset)) {
        return;
    }
    const end = endOffset !== undefined && !Number.isNaN(endOffset) ? endOffset : startOffset;
    if (isLinked) {
        vscode.postMessage({ type: 'selectInputOffsets', startOffset, endOffset: end });
        return;
    }
    inputEl.focus();
    inputEl.setSelectionRange(Math.max(0, startOffset), Math.max(startOffset, end));
}

function bindAmbigButton(ambigBtn: SVGGElement): void {
    const cycle = (): void => {
        const ambigId = ambigBtn.dataset.ambigId;
        const total = Number(ambigBtn.dataset.ambigCount ?? 1);
        const idx = Number(ambigBtn.dataset.ambigIndex ?? 0);
        if (ambigId && total > 1) {
            vscode.postMessage({ type: 'selectAmbigBranch', ambigId, ambigIndex: (idx + 1) % total });
        }
    };
    ambigBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        cycle();
    });
    onActivateKey(ambigBtn, cycle);
}

function bindTreeNode(nodeEl: SVGGElement): void {
    const selectNode = (): void => {
        const start = nodeEl.dataset.startOffset ? Number(nodeEl.dataset.startOffset) : undefined;
        const end = nodeEl.dataset.endOffset ? Number(nodeEl.dataset.endOffset) : undefined;
        highlightInputOffsets(start, end);
        if (nodeEl.dataset.grammarUri) {
            vscode.postMessage({ type: 'navigateToRange', uri: nodeEl.dataset.grammarUri, line: Number(nodeEl.dataset.grammarLine ?? 0), character: Number(nodeEl.dataset.grammarChar ?? 0) });
        }
    };
    nodeEl.addEventListener('click', selectNode);
    onActivateKey(nodeEl, selectNode);
    nodeEl.addEventListener('dblclick', (event) => {
        event.stopPropagation();
        if (nodeEl.dataset.nodeId) {
            vscode.postMessage({ type: 'toggleCollapse', nodeId: nodeEl.dataset.nodeId });
        }
    });
}

function renderTree(treeSvg: string): void {
    if (!treeSvg) {
        treeStage.replaceChildren(createEl('p', 'empty-state', 'No parse tree yet.'));
        return;
    }
    const svg = mountSvg(treeStage, treeSvg);
    zoom.apply(svg);
    if (!svg) {
        return;
    }
    for (const ambigBtn of Array.from(svg.querySelectorAll<SVGGElement>('.pt-ambig-cycle'))) {
        bindAmbigButton(ambigBtn);
    }
    for (const nodeEl of Array.from(svg.querySelectorAll<SVGGElement>('.pt-node'))) {
        bindTreeNode(nodeEl);
    }
}

function renderTokens(tokens: ITokenPayload[]): void {
    const frag = document.createDocumentFragment();
    tokens.forEach((tok, idx) => {
        const tr = createEl('tr');
        tr.appendChild(createEl('td', undefined, String(idx + 1)));
        tr.appendChild(createEl('td', undefined, tok.type));
        tr.appendChild(createEl('td', undefined, tok.value));
        tr.appendChild(createEl('td', undefined, `${tok.range.start.line + 1}:${tok.range.start.character + 1}`));
        tr.appendChild(createEl('td', undefined, `${tok.startOffset}-${tok.endOffset}`));
        tr.addEventListener('click', () => {
            highlightInputOffsets(tok.startOffset, tok.endOffset);
            if (tok.grammarLocation) {
                vscode.postMessage({ type: 'navigateToRange', uri: tok.grammarLocation.uri, line: tok.grammarLocation.range.start.line, character: tok.grammarLocation.range.start.character });
            }
        });
        frag.appendChild(tr);
    });
    tokensBody.replaceChildren(frag);
}

function renderError(error: IErrorPayload | null): void {
    if (!error) {
        errorEl.hidden = true;
        errorEl.replaceChildren();
        return;
    }
    errorEl.hidden = false;
    const top = createEl('div', 'pg-error-top');
    top.appendChild(createEl('span', undefined, `Line ${error.line + 1}, Col ${error.character + 1} — ${error.message}`));
    const jumpBtn = createEl('button', 'btn-link', 'Jump to error');
    jumpBtn.type = 'button';
    jumpBtn.addEventListener('click', () => {
        if (isLinked) {
            vscode.postMessage({ type: 'focusError' });
        } else {
            highlightInputOffsets(error.offset, error.offset + Math.max(0, error.length));
        }
    });
    top.appendChild(jumpBtn);

    const children: Node[] = [top];
    if (error.expected?.length) {
        const chips = createEl('div', 'pg-error-chips');
        chips.appendChild(createEl('span', 'status-text', 'Expected: '));
        for (const item of error.expected) {
            chips.appendChild(createEl('span', 'chip', item));
        }
        children.push(chips);
    }
    errorEl.replaceChildren(...children);
}

function syncStartRules(rules: string[], active: string): void {
    if (!Array.isArray(rules) || rules.length === 0) {
        return;
    }
    startSelect.replaceChildren(...rules.map((name) => {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        opt.selected = name === active;
        return opt;
    }));
}

function applyLinkState(msg: Record<string, unknown>): void {
    isLinked = Boolean(msg.linked);
    inlinePane.hidden = isLinked;
    unlinkBtn.hidden = !isLinked;
    openEditorBtn.textContent = isLinked ? 'Focus' : 'Open in Editor';
    sourcePill.textContent = isLinked
        ? `${String(msg.fileName ?? 'input')} · Ln ${String(msg.line ?? 1)}:${String(msg.character ?? 1)}`
        : 'Inline input';
}

function applySyncedConfig(msg: Record<string, unknown>): void {
    if (typeof msg.startRule === 'string') {
        startSelect.value = msg.startRule;
    }
    if (msg.parser === 'earley' || msg.parser === 'lalr') {
        setParserMode(msg.parser);
    }
    if (typeof msg.lexer === 'string') {
        lexerSelect.value = msg.lexer;
    }
    if (typeof msg.ambiguity === 'string') {
        ambiguitySelect.value = msg.ambiguity;
    }
    if (typeof msg.keepAllTokens === 'boolean') {
        keepTokensChk.checked = msg.keepAllTokens;
    }
    if (typeof msg.maybePlaceholders === 'boolean') {
        placeholdersChk.checked = msg.maybePlaceholders;
    }
}

function handleParseResult(msg: Record<string, unknown>): void {
    const ok = Boolean(msg.ok);
    const cacheTag = msg.cacheHit ? ' · cached' : '';
    const truncTag = msg.treeTruncated ? ' · truncated' : '';
    statusEl.className = ok ? 'status-pill ok' : 'status-pill err';
    statusEl.textContent = ok ? `✓ Parsed${cacheTag}${truncTag}` : '● Error';
    ambigWrap.hidden = !msg.hasAmbiguity;
    syncStartRules((msg.availableStartRules as string[]) ?? [], String(msg.startRule ?? ''));
    const warnings = (msg.warnings as string[]) ?? [];
    warningsEl.hidden = warnings.length === 0;
    warningsEl.textContent = warnings.join(' ');
    renderError((msg.error as IErrorPayload | null) ?? null);
    renderTree(String(msg.treeSvg ?? ''));
    renderTokens((msg.tokens as ITokenPayload[]) ?? []);
    prettyPre.textContent = String(msg.prettyText ?? '');
}

inputEl.addEventListener('input', scheduleParse);
openEditorBtn.addEventListener('click', () => vscode.postMessage({ type: 'openInputInEditor' }));
document.getElementById('pg-link-file')?.addEventListener('click', () => vscode.postMessage({ type: 'linkInputFile' }));
unlinkBtn.addEventListener('click', () => vscode.postMessage({ type: 'unlinkInput' }));
earleyBtn.addEventListener('click', () => { setParserMode('earley'); postParse(); });
lalrBtn.addEventListener('click', () => { setParserMode('lalr'); postParse(); });
for (const control of [startSelect, lexerSelect, ambiguitySelect, keepTokensChk, placeholdersChk]) {
    control.addEventListener('change', postParse);
}
document.getElementById('pg-run')?.addEventListener('click', postParse);
document.getElementById('pg-case-save')?.addEventListener('click', () => vscode.postMessage({ type: 'promptSaveCase' }));

const emitViewOptions = (): void => {
    vscode.postMessage({ type: 'setViewOptions', layoutMode: layoutSelect.value, orientation: orientSelect.value, showAllAmbigBranches: showAllAmbigChk.checked });
};
layoutSelect.addEventListener('change', emitViewOptions);
orientSelect.addEventListener('change', emitViewOptions);
showAllAmbigChk.addEventListener('change', emitViewOptions);

document.getElementById('pg-zoom-in')?.addEventListener('click', () => zoom.zoomIn());
document.getElementById('pg-zoom-out')?.addEventListener('click', () => zoom.zoomOut());
document.getElementById('pg-zoom-pct')?.addEventListener('click', () => zoom.reset());
document.getElementById('pg-zoom-reset')?.addEventListener('click', () => zoom.fit());
for (const [id, type] of [['pg-export-svg', 'exportSvg'], ['pg-export-json', 'exportJson'], ['pg-export-dot', 'exportDot']] as const) {
    document.getElementById(id)?.addEventListener('click', () => {
        closeExportMenu();
        vscode.postMessage({ type });
    });
}
document.getElementById('pg-copy-pretty')?.addEventListener('click', () => {
    if (navigator.clipboard && prettyPre.textContent) {
        void navigator.clipboard.writeText(prettyPre.textContent);
    }
});

window.addEventListener('message', (event) => {
    const msg = event.data as Record<string, unknown>;
    const handlers: Readonly<Record<string, () => void>> = {
        result: () => handleParseResult(msg),
        treeUpdate: () => renderTree(String(msg.treeSvg ?? '')),
        linkState: () => applyLinkState(msg),
        syncConfig: () => applySyncedConfig(msg),
        setInput: () => { inputEl.value = String(msg.inputText ?? ''); }
    };
    handlers[String(msg.type)]?.();
});

vscode.postMessage({ type: 'ready' });
