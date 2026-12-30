interface IVsCodeApi {
    postMessage(message: unknown): void;
}

declare function acquireVsCodeApi(): IVsCodeApi;

interface ISentenceItem {
    text: string;
    tokenCount: number;
    charLength: number;
    depth: number;
    valid: boolean;
    error: string | null;
}

interface ISentenceResponse {
    ok: boolean;
    error: string | null;
    startRule: string | null;
    availableStartRules: string[];
    seed: number | null;
    warnings: string[];
    sentences: ISentenceItem[];
}

const vscode = acquireVsCodeApi();

const formEl = document.getElementById('sg-form') as HTMLFormElement;
const startEl = document.getElementById('sg-start') as HTMLSelectElement;
const countEl = document.getElementById('sg-count') as HTMLInputElement;
const depthEl = document.getElementById('sg-depth') as HTMLInputElement;
const repeatEl = document.getElementById('sg-repeat') as HTMLInputElement;
const convergenceEl = document.getElementById('sg-convergence') as HTMLInputElement;
const seedEl = document.getElementById('sg-seed') as HTMLInputElement;
const asciiEl = document.getElementById('sg-ascii') as HTMLInputElement;
const copyAllBtn = document.getElementById('sg-copy-all') as HTMLButtonElement;
const copyPytestBtn = document.getElementById('sg-copy-pytest') as HTMLButtonElement;
const exportJsonBtn = document.getElementById('sg-export-json') as HTMLButtonElement;
const liveEl = document.getElementById('sg-live-status') as HTMLSpanElement;
const metaEl = document.getElementById('sg-meta') as HTMLDivElement;
const warningsEl = document.getElementById('sg-warnings') as HTMLDivElement;
const errorEl = document.getElementById('sg-error') as HTMLDivElement;
const listEl = document.getElementById('sg-list') as HTMLUListElement;

function clearInvalid(input: HTMLInputElement): void {
    input.removeAttribute('aria-invalid');
}

function validateSeed(): number | undefined | null {
    const raw = seedEl.value.trim();
    if (!raw) {
        clearInvalid(seedEl);
        return undefined;
    }
    if (!/^-?[0-9]+$/.test(raw)) {
        seedEl.setAttribute('aria-invalid', 'true');
        liveEl.textContent = 'Seed must be an integer.';
        return null;
    }
    clearInvalid(seedEl);
    return Number.parseInt(raw, 10);
}

function readFormOptions(): Record<string, unknown> | undefined {
    const seed = validateSeed();
    if (seed === null) {
        return undefined;
    }
    return {
        startRule: startEl.value || undefined,
        count: Number.parseInt(countEl.value, 10),
        maxDepth: Number.parseInt(depthEl.value, 10),
        maxRepeat: Number.parseInt(repeatEl.value, 10),
        convergenceFactor: Number.parseFloat(convergenceEl.value),
        seed,
        asciiOnly: asciiEl.checked
    };
}

function populateStartRules(rules: string[], selected: string): void {
    startEl.replaceChildren();
    for (const rule of rules) {
        const option = document.createElement('option');
        option.value = rule;
        option.textContent = rule;
        if (rule === selected) {
            option.selected = true;
        }
        startEl.appendChild(option);
    }
}

function createActionButton(label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
}

function renderSentenceCard(item: ISentenceItem, index: number): HTMLLIElement {
    const li = document.createElement('li');
    li.className = 'sg-card';

    const head = document.createElement('div');
    head.className = 'sg-card-head';

    const idx = document.createElement('span');
    idx.className = 'sg-index';
    idx.textContent = `#${index + 1}`;
    head.appendChild(idx);

    const stats = document.createElement('span');
    stats.className = 'sg-chip';
    stats.textContent = `${item.tokenCount} tokens · depth ${item.depth} · ${item.charLength} chars`;
    head.appendChild(stats);

    if (!item.valid) {
        const invalidBadge = document.createElement('span');
        invalidBadge.className = 'sg-chip sg-status-error';
        invalidBadge.textContent = item.error ? `Invalid: ${item.error}` : 'Invalid';
        head.appendChild(invalidBadge);
    }

    const actions = document.createElement('div');
    actions.className = 'sg-actions';
    actions.append(
        createActionButton('▶ Playground', () => vscode.postMessage({ type: 'sendToPlayground', text: item.text })),
        createActionButton('+ Test Case', () => vscode.postMessage({ type: 'saveAsTestCase', index })),
        createActionButton('Copy', () => vscode.postMessage({ type: 'copyText', text: item.text }))
    );
    head.appendChild(actions);
    li.appendChild(head);

    const pre = document.createElement('pre');
    pre.className = item.text === '' ? 'sg-code sg-empty' : 'sg-code';
    pre.textContent = item.text === '' ? '(empty string ε)' : item.text;
    li.appendChild(pre);

    return li;
}

function renderResults(data: ISentenceResponse): void {
    populateStartRules(data.availableStartRules ?? [], data.startRule ?? '');

    if (!data.ok) {
        errorEl.hidden = false;
        errorEl.textContent = data.error ?? 'Failed to generate sample sentences.';
    } else {
        errorEl.hidden = true;
        errorEl.textContent = '';
    }

    if (data.warnings && data.warnings.length > 0) {
        warningsEl.hidden = false;
        warningsEl.textContent = data.warnings.join(' · ');
    } else {
        warningsEl.hidden = true;
        warningsEl.textContent = '';
    }

    const sentences = data.sentences ?? [];
    const seedLabel = data.seed === null ? 'random' : String(data.seed);
    metaEl.textContent = data.ok
        ? `Generated ${sentences.length} sample(s) for "${data.startRule ?? ''}" (seed: ${seedLabel}).`
        : `Generation failed${data.startRule ? ` for "${data.startRule}"` : ''}.`;

    listEl.replaceChildren();
    sentences.forEach((item, index) => {
        listEl.appendChild(renderSentenceCard(item, index));
    });
}

seedEl.addEventListener('input', () => clearInvalid(seedEl));
seedEl.addEventListener('blur', () => {
    validateSeed();
});

formEl.addEventListener('submit', (event) => {
    event.preventDefault();
    const options = readFormOptions();
    if (!options) {
        seedEl.focus();
        return;
    }
    liveEl.textContent = 'Generating…';
    vscode.postMessage({ type: 'generate', options });
});

copyAllBtn.addEventListener('click', () => {
    vscode.postMessage({ type: 'copyAll' });
});
copyPytestBtn.addEventListener('click', () => {
    vscode.postMessage({ type: 'copyPytest' });
});
exportJsonBtn.addEventListener('click', () => {
    vscode.postMessage({ type: 'exportJson' });
});

window.addEventListener('message', (event: MessageEvent) => {
    const msg = event.data as {
        type?: string;
        data?: ISentenceResponse;
        message?: string;
        availableStartRules?: string[];
        startRule?: string;
    };
    if (msg.type === 'results' && msg.data) {
        renderResults(msg.data);
        liveEl.textContent = msg.data.ok
            ? `Ready (${msg.data.sentences.length} sentences).`
            : 'Generation failed.';
    } else if (msg.type === 'error' && msg.message) {
        if (Array.isArray(msg.availableStartRules) && msg.availableStartRules.length > 0) {
            populateStartRules(msg.availableStartRules, msg.startRule || startEl.value);
        }
        errorEl.hidden = false;
        errorEl.textContent = msg.message;
        liveEl.textContent = 'Generation failed.';
    } else if (msg.type === 'notice' && msg.message) {
        liveEl.textContent = msg.message;
    }
});

vscode.postMessage({ type: 'ready' });
