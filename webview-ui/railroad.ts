import { attachZoomController, createEl, getVsCodeApi, mountSvg } from './shared';

interface IDiagramItem {
    name: string;
    kind: string;
    sourceUri: string;
    line: number;
    character: number;
    svg: string;
}

const vscode = getVsCodeApi();
const stage = document.getElementById('rr-stage')!;
const searchInput = document.getElementById('rr-search') as HTMLInputElement;
const pinToggle = document.getElementById('rr-pin') as HTMLInputElement;
const terminalsToggle = document.getElementById('rr-terminals') as HTMLInputElement;
const templatesToggle = document.getElementById('rr-templates') as HTMLInputElement;
const importedToggle = document.getElementById('rr-imported') as HTMLInputElement;
const zoomPctEl = document.getElementById('rr-zoom-pct')!;
const zoom = attachZoomController(stage, {
    onChange: (scale) => {
        zoomPctEl.textContent = `${Math.round(scale * 100)}%`;
    },
    wheelZoomRequiresModifier: () => stage.querySelectorAll('.diagram-card').length > 1
});

let diagrams: IDiagramItem[] = [];
const expandedSlots = new Map<string, HTMLElement>();

function attachSvgInteractions(card: HTMLElement, svg: SVGSVGElement | undefined): void {
    if (!svg) {
        return;
    }
    const nodes = svg.querySelectorAll<SVGGElement>('[data-symbol]');
    for (const node of Array.from(nodes)) {
        const handler = (event: MouseEvent | KeyboardEvent): void => {
            const symbol = node.dataset.symbol;
            if (!symbol) {
                return;
            }
            const isJump =
                event instanceof MouseEvent
                    ? event.ctrlKey || event.metaKey
                    : event.ctrlKey || event.metaKey;
            if (isJump && node.dataset.targetUri) {
                vscode.postMessage({
                    type: 'navigateToRange',
                    uri: node.dataset.targetUri,
                    line: Number(node.dataset.targetLine ?? 0),
                    character: Number(node.dataset.targetChar ?? 0)
                });
                return;
            }
            let slot = expandedSlots.get(symbol);
            if (!slot) {
                slot = createEl('div', 'inline-expanded');
                expandedSlots.set(symbol, slot);
                card.appendChild(slot);
            }
            vscode.postMessage({ type: 'expandSymbol', symbol });
        };
        node.addEventListener('click', handler);
        node.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                handler(event);
            }
        });
    }
}

function render(): void {
    const query = searchInput.value.trim().toLowerCase();
    const visible = query
        ? diagrams.filter((d) => d.name.toLowerCase().includes(query))
        : diagrams;

    if (visible.length === 0) {
        stage.replaceChildren(createEl('p', 'empty-state', 'No matching railroad diagrams.'));
        return;
    }

    expandedSlots.clear();
    const frag = document.createDocumentFragment();
    let firstSvg: SVGSVGElement | undefined;

    for (const item of visible) {
        const card = createEl('section', 'diagram-card');
        const header = createEl('div', 'diagram-card-header');
        header.appendChild(createEl('h2', 'diagram-card-title', item.name));

        const jumpBtn = createEl('button', undefined, 'Go to Definition');
        jumpBtn.type = 'button';
        jumpBtn.addEventListener('click', () => {
            vscode.postMessage({
                type: 'navigateToRange',
                uri: item.sourceUri,
                line: item.line,
                character: item.character
            });
        });
        header.appendChild(jumpBtn);
        card.appendChild(header);

        const wrap = createEl('div');
        const svg = mountSvg(wrap, item.svg);
        if (!firstSvg && svg) {
            firstSvg = svg;
        }
        attachSvgInteractions(card, svg);
        card.appendChild(wrap);
        frag.appendChild(card);
    }

    stage.replaceChildren(frag);
    zoom.apply(firstSvg);
}

searchInput.addEventListener('input', render);
pinToggle.addEventListener('change', () => vscode.postMessage({ type: 'togglePin', pinned: pinToggle.checked }));

const emitOptions = (): void => {
    vscode.postMessage({
        type: 'setOptions',
        includeTerminals: terminalsToggle.checked,
        expandTemplates: templatesToggle.checked,
        includeImported: importedToggle.checked
    });
};
terminalsToggle.addEventListener('change', emitOptions);
templatesToggle.addEventListener('change', emitOptions);
importedToggle.addEventListener('change', emitOptions);

document.getElementById('rr-zoom-in')?.addEventListener('click', () => zoom.zoomIn());
document.getElementById('rr-zoom-out')?.addEventListener('click', () => zoom.zoomOut());
document.getElementById('rr-zoom-pct')?.addEventListener('click', () => zoom.reset());
document.getElementById('rr-zoom-reset')?.addEventListener('click', () => zoom.fit());
document.getElementById('rr-export-svg')?.addEventListener('click', () => vscode.postMessage({ type: 'exportSvg' }));
document.getElementById('rr-export-html')?.addEventListener('click', () => vscode.postMessage({ type: 'exportHtml' }));

window.addEventListener('message', (event) => {
    const msg = event.data as { type?: string; diagrams?: IDiagramItem[]; name?: string; svg?: string };
    if (msg.type === 'render' && Array.isArray(msg.diagrams)) {
        diagrams = msg.diagrams;
        render();
    } else if (msg.type === 'expanded' && msg.name && msg.svg) {
        const slot = expandedSlots.get(msg.name);
        if (slot) {
            const title = createEl('p', 'status-text', `Expanded: ${msg.name}`);
            const svgWrap = createEl('div');
            mountSvg(svgWrap, msg.svg);
            slot.replaceChildren(title, svgWrap);
            zoom.apply();
        }
    }
});

vscode.postMessage({ type: 'ready' });
