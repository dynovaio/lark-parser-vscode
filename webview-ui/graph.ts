import {
    attachZoomController,
    createEl,
    getVsCodeApi,
    mountSvg,
    wireAccessibleTabs
} from './shared';

interface ILalrStatePayload {
    id: number;
    isStart: boolean;
    hasConflict: boolean;
    kernelItems: string[];
    closureItems: string[];
    reductions: Array<{ lookahead: string; rule: string }>;
}

interface ILalrConflictPayload {
    stateId: number;
    kind: string;
    lookahead: string;
    reduceRule?: string;
    shiftRules?: string[];
    rules?: string[];
}

interface IRenderMessage {
    type: string;
    tab: 'dependency' | 'lalr';
    graphKey: string;
    svg: string;
    cycles?: string[][];
    unreachable?: string[];
    ok?: boolean;
    error?: string | null;
    truncated?: boolean;
    totalStates?: number;
    states?: ILalrStatePayload[];
    conflicts?: ILalrConflictPayload[];
}

const vscode = getVsCodeApi();
const stage = document.getElementById('gr-stage')!;
const inspector = document.getElementById('gr-inspector')!;
const banner = document.getElementById('gr-banner')!;
const depControls = document.getElementById('dep-controls')!;
const lalrControls = document.getElementById('lalr-controls')!;
const termToggle = document.getElementById('gr-terminals') as HTMLInputElement;
const impToggle = document.getElementById('gr-imported') as HTMLInputElement;
const filterInput = document.getElementById('gr-rule-filter') as HTMLInputElement;
const zoom = attachZoomController(stage);

let currentGraphKey = '';
let currentStates: ILalrStatePayload[] = [];
let activeSvg: SVGSVGElement | undefined;

const setTabVisual = wireAccessibleTabs(document.querySelector('[role="tablist"]')!, (tabId) => {
    const tab = tabId === 'tab-lalr' ? 'lalr' : 'dependency';
    depControls.hidden = tab !== 'dependency';
    lalrControls.hidden = tab !== 'lalr';
    vscode.postMessage({ type: 'switchTab', tab });
});

function highlightNodes(ids: ReadonlySet<string>): void {
    if (!activeSvg) {
        return;
    }
    for (const el of Array.from(activeSvg.querySelectorAll<SVGGElement>('.gr-node'))) {
        el.classList.toggle('gr-highlight', ids.has(el.dataset.nodeId ?? ''));
    }
}

function renderDepInspector(cycles: string[][], unreachable: string[]): void {
    const cycleSection = createEl('section', 'inspector-section');
    cycleSection.appendChild(createEl('h3', undefined, `Recursive Cycles (${cycles.length})`));
    const cycleList = createEl('ul', 'inspector-list');
    if (cycles.length === 0) {
        cycleList.appendChild(createEl('li', 'inspector-item', 'No recursive cycles detected.'));
    } else {
        for (const scc of cycles) {
            const item = createEl('li', 'inspector-item clickable', scc.join(' ⇄ '));
            item.addEventListener('click', () => highlightNodes(new Set(scc)));
            cycleList.appendChild(item);
        }
    }
    cycleSection.appendChild(cycleList);

    const reachSection = createEl('section', 'inspector-section');
    reachSection.appendChild(createEl('h3', undefined, `Unreachable Symbols (${unreachable.length})`));
    const reachList = createEl('ul', 'inspector-list');
    if (unreachable.length === 0) {
        reachList.appendChild(createEl('li', 'inspector-item', 'All symbols reachable.'));
    } else {
        for (const name of unreachable) {
            const item = createEl('li', 'inspector-item clickable', name);
            item.addEventListener('click', () => highlightNodes(new Set([name])));
            reachList.appendChild(item);
        }
    }
    reachSection.appendChild(reachList);

    inspector.replaceChildren(cycleSection, reachSection);
}

function showLalrStateDetails(state: ILalrStatePayload): void {
    const section = createEl('section', 'inspector-section');
    section.appendChild(createEl('h3', undefined, `State ${state.id}${state.isStart ? ' (start)' : ''}`));

    section.appendChild(createEl('p', 'status-text', 'Kernel items:'));
    const kernelList = createEl('ul', 'inspector-list');
    for (const item of state.kernelItems) {
        kernelList.appendChild(createEl('li', 'inspector-item', item));
    }
    section.appendChild(kernelList);

    section.appendChild(createEl('p', 'status-text', 'Closure items:'));
    const closureList = createEl('ul', 'inspector-list');
    for (const item of state.closureItems) {
        closureList.appendChild(createEl('li', 'inspector-item', item));
    }
    section.appendChild(closureList);

    if (state.reductions.length > 0) {
        section.appendChild(createEl('p', 'status-text', 'Reductions:'));
        const redList = createEl('ul', 'inspector-list');
        for (const red of state.reductions) {
            redList.appendChild(createEl('li', 'inspector-item', `[${red.lookahead}] → ${red.rule}`));
        }
        section.appendChild(redList);
    }

    const backBtn = createEl('button', undefined, 'Back to Conflicts');
    backBtn.type = 'button';
    backBtn.addEventListener('click', () => renderLalrOverview(lastConflicts));
    inspector.replaceChildren(backBtn, section);
}

let lastConflicts: ILalrConflictPayload[] = [];

function renderLalrOverview(conflicts: ILalrConflictPayload[]): void {
    lastConflicts = conflicts;
    const section = createEl('section', 'inspector-section');
    section.appendChild(createEl('h3', undefined, `Conflicts (${conflicts.length})`));
    const list = createEl('ul', 'inspector-list');
    if (conflicts.length === 0) {
        list.appendChild(createEl('li', 'inspector-item', 'No Shift/Reduce or Reduce/Reduce conflicts.'));
    } else {
        for (const c of conflicts) {
            const label =
                c.kind === 'reduce_reduce'
                    ? `State ${c.stateId} R/R [${c.lookahead}]: ${(c.rules ?? []).join(', ')}`
                    : `State ${c.stateId} S/R [${c.lookahead}]: reduce ${c.reduceRule ?? ''}`;
            const item = createEl('li', 'inspector-item clickable conflict', label);
            item.addEventListener('click', () => {
                highlightNodes(new Set([`S${c.stateId}`]));
                const found = currentStates.find((s) => s.id === c.stateId);
                if (found) {
                    showLalrStateDetails(found);
                }
            });
            list.appendChild(item);
        }
    }
    section.appendChild(list);
    inspector.replaceChildren(section);
}

function attachNodeDragging(svg: SVGSVGElement | undefined): void {
    if (!svg) {
        return;
    }
    for (const nodeEl of Array.from(svg.querySelectorAll<SVGGElement>('.gr-node'))) {
        let dragging = false;
        let startX = 0;
        let startY = 0;
        let originX = Number(nodeEl.dataset.x ?? 0);
        let originY = Number(nodeEl.dataset.y ?? 0);

        nodeEl.addEventListener('pointerdown', (event) => {
            dragging = true;
            startX = event.clientX;
            startY = event.clientY;
            originX = Number(nodeEl.dataset.x ?? 0);
            originY = Number(nodeEl.dataset.y ?? 0);
            nodeEl.setPointerCapture(event.pointerId);
        });
        nodeEl.addEventListener('pointermove', (event) => {
            if (!dragging) {
                return;
            }
            const scale = zoom.getScale() || 1;
            const nx = originX + (event.clientX - startX) / scale;
            const ny = originY + (event.clientY - startY) / scale;
            nodeEl.setAttribute('transform', `translate(${Math.round(nx)},${Math.round(ny)})`);
            nodeEl.dataset.x = String(nx);
            nodeEl.dataset.y = String(ny);
        });
        nodeEl.addEventListener('pointerup', (event) => {
            if (!dragging) {
                return;
            }
            dragging = false;
            nodeEl.releasePointerCapture(event.pointerId);
            const nodeId = nodeEl.dataset.nodeId;
            if (nodeId) {
                const nx = Number(nodeEl.dataset.x ?? originX);
                const ny = Number(nodeEl.dataset.y ?? originY);
                if (Math.abs(nx - originX) > 2 || Math.abs(ny - originY) > 2) {
                    vscode.postMessage({
                        type: 'saveNodePosition',
                        graphKey: currentGraphKey,
                        nodeId,
                        x: Math.round(nx),
                        y: Math.round(ny)
                    });
                }
            }
        });
        nodeEl.addEventListener('click', () => {
            const id = nodeEl.dataset.nodeId ?? '';
            if (id.startsWith('S')) {
                const stateId = Number(id.slice(1));
                const state = currentStates.find((s) => s.id === stateId);
                if (state) {
                    showLalrStateDetails(state);
                }
            }
        });
        nodeEl.addEventListener('dblclick', () => {
            if (nodeEl.dataset.uri) {
                vscode.postMessage({
                    type: 'navigateToRange',
                    uri: nodeEl.dataset.uri,
                    line: Number(nodeEl.dataset.line ?? 0),
                    character: Number(nodeEl.dataset.char ?? 0)
                });
            }
        });
    }
}

termToggle.addEventListener('change', () => {
    vscode.postMessage({
        type: 'setDepOptions',
        includeTerminals: termToggle.checked,
        includeImported: impToggle.checked
    });
});
impToggle.addEventListener('change', () => {
    vscode.postMessage({
        type: 'setDepOptions',
        includeTerminals: termToggle.checked,
        includeImported: impToggle.checked
    });
});
let filterTimer: number | undefined;
filterInput.addEventListener('input', () => {
    if (filterTimer !== undefined) {
        window.clearTimeout(filterTimer);
    }
    filterTimer = window.setTimeout(() => {
        vscode.postMessage({ type: 'setRuleFilter', ruleFilter: filterInput.value.trim() });
    }, 200);
});

document.getElementById('gr-zoom-in')?.addEventListener('click', () => zoom.zoomIn());
document.getElementById('gr-zoom-out')?.addEventListener('click', () => zoom.zoomOut());
document.getElementById('gr-zoom-reset')?.addEventListener('click', () => zoom.reset());
document.getElementById('gr-reset-layout')?.addEventListener('click', () => vscode.postMessage({ type: 'resetLayout' }));
document.getElementById('gr-export-svg')?.addEventListener('click', () => vscode.postMessage({ type: 'exportSvg' }));
document.getElementById('gr-export-dot')?.addEventListener('click', () => vscode.postMessage({ type: 'exportDot' }));

window.addEventListener('message', (event) => {
    const msg = event.data as IRenderMessage;
    if (msg.type !== 'render') {
        return;
    }
    currentGraphKey = msg.graphKey;
    setTabVisual(msg.tab === 'lalr' ? 'tab-lalr' : 'tab-dep');
    depControls.hidden = msg.tab !== 'dependency';
    lalrControls.hidden = msg.tab !== 'lalr';

    if (msg.error) {
        banner.hidden = false;
        banner.className = 'alert-banner';
        banner.setAttribute('role', 'alert');
        banner.textContent = msg.error;
    } else if (msg.truncated) {
        banner.hidden = false;
        banner.className = 'warn-banner';
        banner.textContent = `Showing subset of ${msg.totalStates ?? 0} LALR(1) states. Use Rule Filter to narrow down.`;
    } else {
        banner.hidden = true;
        banner.textContent = '';
    }

    if (msg.svg) {
        activeSvg = mountSvg(stage, msg.svg);
        zoom.apply(activeSvg);
        attachNodeDragging(activeSvg);
    } else {
        activeSvg = undefined;
        stage.replaceChildren(createEl('p', 'empty-state', 'No graph data available.'));
    }

    if (msg.tab === 'dependency') {
        currentStates = [];
        renderDepInspector(msg.cycles ?? [], msg.unreachable ?? []);
    } else {
        currentStates = msg.states ?? [];
        renderLalrOverview(msg.conflicts ?? []);
    }
});

vscode.postMessage({ type: 'ready' });
