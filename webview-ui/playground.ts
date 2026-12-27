import {
    attachZoomController,
    createEl,
    getVsCodeApi,
    mountSvg,
    onActivateKey,
    wireAccessibleTabs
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

interface ISavedCase {
    id: string;
    name: string;
    startRule: string;
    parser: 'earley' | 'lalr';
    lexer: string;
    ambiguity: 'resolve' | 'explicit';
    keepAllTokens: boolean;
    maybePlaceholders: boolean;
    input: string;
}

const vscode = getVsCodeApi();
const startSelect = document.getElementById('pg-start') as HTMLSelectElement;
const parserSelect = document.getElementById('pg-parser') as HTMLSelectElement;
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
const showAllAmbigChk = document.getElementById('pg-show-all-ambig') as HTMLInputElement;
const caseSelect = document.getElementById('pg-case-select') as HTMLSelectElement;
const caseNameInput = document.getElementById('pg-case-name') as HTMLInputElement;
const caseResultsEl = document.getElementById('pg-case-results')!;
const zoom = attachZoomController(treeStage);

let savedCases: ISavedCase[] = [];
let debounceHandle: number | undefined;

wireAccessibleTabs(document.querySelector('[role="tablist"]')!, () => undefined);

function postParse(): void {
    vscode.postMessage({
        type: 'parse',
        inputText: inputEl.value,
        startRule: startSelect.value || undefined,
        parser: parserSelect.value,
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
            vscode.postMessage({
                type: 'navigateToRange',
                uri: nodeEl.dataset.grammarUri,
                line: Number(nodeEl.dataset.grammarLine ?? 0),
                character: Number(nodeEl.dataset.grammarChar ?? 0)
            });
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
                vscode.postMessage({
                    type: 'navigateToRange',
                    uri: tok.grammarLocation.uri,
                    line: tok.grammarLocation.range.start.line,
                    character: tok.grammarLocation.range.start.character
                });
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
    const header = createEl(
        'div',
        undefined,
        `Line ${error.line + 1}, Col ${error.character + 1}: ${error.message}`
    );
    const children: Node[] = [header];
    if (error.expected && error.expected.length > 0) {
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
    const opts = rules.map((name) => {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        opt.selected = name === active;
        return opt;
    });
    startSelect.replaceChildren(...opts);
}

function renderCases(cases: ISavedCase[]): void {
    savedCases = cases;
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = cases.length > 0 ? `(${cases.length} saved)` : '(none)';
    const opts = [placeholder];
    for (const tc of cases) {
        const opt = document.createElement('option');
        opt.value = tc.id;
        opt.textContent = tc.name;
        opts.push(opt);
    }
    caseSelect.replaceChildren(...opts);
}

inputEl.addEventListener('input', scheduleParse);
for (const control of [startSelect, parserSelect, lexerSelect, ambiguitySelect, keepTokensChk, placeholdersChk]) {
    control.addEventListener('change', postParse);
}
document.getElementById('pg-run')?.addEventListener('click', postParse);

const emitViewOptions = (): void => {
    vscode.postMessage({
        type: 'setViewOptions',
        layoutMode: layoutSelect.value,
        orientation: orientSelect.value,
        showAllAmbigBranches: showAllAmbigChk.checked
    });
};
layoutSelect.addEventListener('change', emitViewOptions);
orientSelect.addEventListener('change', emitViewOptions);
showAllAmbigChk.addEventListener('change', emitViewOptions);

document.getElementById('pg-zoom-in')?.addEventListener('click', () => zoom.zoomIn());
document.getElementById('pg-zoom-out')?.addEventListener('click', () => zoom.zoomOut());
document.getElementById('pg-zoom-reset')?.addEventListener('click', () => zoom.reset());
document.getElementById('pg-export-svg')?.addEventListener('click', () => vscode.postMessage({ type: 'exportSvg' }));
document.getElementById('pg-export-json')?.addEventListener('click', () => vscode.postMessage({ type: 'exportJson' }));
document.getElementById('pg-export-dot')?.addEventListener('click', () => vscode.postMessage({ type: 'exportDot' }));
document.getElementById('pg-copy-pretty')?.addEventListener('click', () => {
    if (navigator.clipboard && prettyPre.textContent) {
        void navigator.clipboard.writeText(prettyPre.textContent);
    }
});

caseSelect.addEventListener('change', () => {
    const selected = savedCases.find((c) => c.id === caseSelect.value);
    if (!selected) {
        return;
    }
    caseNameInput.value = selected.name;
    inputEl.value = selected.input;
    startSelect.value = selected.startRule;
    parserSelect.value = selected.parser;
    lexerSelect.value = selected.lexer;
    ambiguitySelect.value = selected.ambiguity;
    keepTokensChk.checked = selected.keepAllTokens;
    placeholdersChk.checked = selected.maybePlaceholders;
    postParse();
});

document.getElementById('pg-case-save')?.addEventListener('click', () => {
    const name = caseNameInput.value.trim();
    if (!name) {
        return;
    }
    vscode.postMessage({
        type: 'saveCase',
        testCase: {
            id: caseSelect.value || undefined,
            name
        }
    });
});
document.getElementById('pg-case-delete')?.addEventListener('click', () => {
    if (caseSelect.value) {
        vscode.postMessage({ type: 'deleteCase', testCaseId: caseSelect.value });
    }
});
document.getElementById('pg-case-run-all')?.addEventListener('click', () => {
    vscode.postMessage({ type: 'runAllCases' });
});

function handleParseResult(msg: Record<string, unknown>): void {
    const ok = Boolean(msg.ok);
    const cacheTag = msg.cacheHit ? ' (cached)' : '';
    const truncTag = msg.treeTruncated ? ' [truncated]' : '';
    statusEl.textContent = ok ? `Parsed OK${cacheTag}${truncTag}` : 'Parse error';
    syncStartRules((msg.availableStartRules as string[]) ?? [], String(msg.startRule ?? ''));
    const warnings = (msg.warnings as string[]) ?? [];
    warningsEl.hidden = warnings.length === 0;
    warningsEl.textContent = warnings.join(' ');
    renderError((msg.error as IErrorPayload | null) ?? null);
    renderTree(String(msg.treeSvg ?? ''));
    renderTokens((msg.tokens as ITokenPayload[]) ?? []);
    prettyPre.textContent = String(msg.prettyText ?? '');
}

function handleCaseResults(msg: Record<string, unknown>): void {
    const results = (msg.results as Array<{ name: string; pass: boolean; detail: string }>) ?? [];
    const nodes = results.map((r) =>
        createEl('span', r.pass ? 'case-pass' : 'case-fail', `${r.pass ? '✔' : '✘'} ${r.name} (${r.detail})`)
    );
    caseResultsEl.replaceChildren(...nodes);
}

window.addEventListener('message', (event) => {
    const msg = event.data as Record<string, unknown>;
    const handlers: Readonly<Record<string, () => void>> = {
        result: () => handleParseResult(msg),
        treeUpdate: () => renderTree(String(msg.treeSvg ?? '')),
        cases: () => renderCases((msg.cases as ISavedCase[]) ?? []),
        caseResults: () => handleCaseResults(msg)
    };
    handlers[String(msg.type)]?.();
});

vscode.postMessage({ type: 'ready' });
