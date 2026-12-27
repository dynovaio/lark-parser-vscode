import type {
    ILarkDependencyGraphResponse,
    ILarkLalrGraphResponse,
    INodePosition
} from './types';
import { dotQuote, estimateTextWidth, round, svgEl, svgText } from './xml';

export interface IGraphNode {
    id: string;
    label: string;
    subtitle?: string;
    kind: string;
    isStart?: boolean;
    isReachable?: boolean;
    inCycle?: boolean;
    hasConflict?: boolean;
    uri?: string | null;
    line?: number;
    character?: number;
}

export interface IGraphEdge {
    source: string;
    target: string;
    label?: string;
    kind?: string;
}

export interface IGraphRenderOptions {
    title?: string;
    positionOverrides?: Readonly<Record<string, INodePosition>>;
    selectedNodeId?: string;
    highlightedNodeIds?: ReadonlySet<string>;
}

interface IPlacedNode extends IGraphNode {
    x: number;
    y: number;
    width: number;
    height: number;
    layer: number;
}

const LAYER_GAP_Y = 72;
const NODE_GAP_X = 34;
const PADDING = 32;

export function fromDependencyGraph(model: ILarkDependencyGraphResponse): {
    nodes: IGraphNode[];
    edges: IGraphEdge[];
} {
    const nodes: IGraphNode[] = model.nodes.map((node) => ({
        id: node.id,
        label: node.label,
        subtitle: node.modulePath ?? (node.isStdlib ? 'stdlib' : undefined),
        kind: node.kind,
        isStart: node.isStart,
        isReachable: node.isReachable,
        inCycle: node.inCycle,
        uri: node.uri,
        line: node.selectionRange?.start.line,
        character: node.selectionRange?.start.character
    }));
    const edges: IGraphEdge[] = model.edges.map((edge) => ({
        source: edge.source,
        target: edge.target,
        kind: edge.kind
    }));
    return { nodes, edges };
}

export function fromLalrGraph(model: ILarkLalrGraphResponse): {
    nodes: IGraphNode[];
    edges: IGraphEdge[];
} {
    const nodes: IGraphNode[] = model.states.map((state) => ({
        id: `S${state.id}`,
        label: `State ${state.id}`,
        subtitle: state.kernelItems[0] ?? `${state.closureItems.length} items`,
        kind: state.hasConflict ? 'lalr_conflict' : 'lalr_state',
        isStart: state.isStart,
        isReachable: true,
        hasConflict: state.hasConflict
    }));
    const edges: IGraphEdge[] = model.transitions.map((tr) => ({
        source: `S${tr.from}`,
        target: `S${tr.to}`,
        label: tr.symbol,
        kind: tr.isTerminal ? 'shift' : 'goto'
    }));
    return { nodes, edges };
}

function extractDagEdges(
    nodes: readonly IGraphNode[],
    edges: readonly IGraphEdge[]
): Array<[string, string]> {
    const adj = new Map<string, string[]>();
    const nodeIds = new Set(nodes.map((n) => n.id));
    for (const node of nodes) {
        adj.set(node.id, []);
    }
    for (const edge of edges) {
        if (edge.source !== edge.target && nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
            adj.get(edge.source)?.push(edge.target);
        }
    }

    const visited = new Set<string>();
    const inStack = new Set<string>();
    const dagEdges: Array<[string, string]> = [];
    const dfs = (u: string): void => {
        visited.add(u);
        inStack.add(u);
        for (const v of adj.get(u) ?? []) {
            if (inStack.has(v)) {
                continue;
            }
            dagEdges.push([u, v]);
            if (!visited.has(v)) {
                dfs(v);
            }
        }
        inStack.delete(u);
    };

    const roots = [...nodes.filter((n) => n.isStart), ...nodes];
    for (const node of roots) {
        if (!visited.has(node.id)) {
            dfs(node.id);
        }
    }
    return dagEdges;
}

function buildAcyclicLayers(
    nodes: readonly IGraphNode[],
    edges: readonly IGraphEdge[]
): Map<string, number> {
    const dagEdges = extractDagEdges(nodes, edges);
    const layers = new Map<string, number>(nodes.map((n) => [n.id, 0]));
    for (let iter = 0; iter < Math.min(nodes.length, 32); iter++) {
        let changed = false;
        for (const [u, v] of dagEdges) {
            const candidate = (layers.get(u) ?? 0) + 1;
            if (candidate > (layers.get(v) ?? 0)) {
                layers.set(v, candidate);
                changed = true;
            }
        }
        if (!changed) {
            break;
        }
    }
    return layers;
}

function reduceCrossings(
    layerLists: string[][],
    edges: readonly IGraphEdge[]
): void {
    const incoming = new Map<string, string[]>();
    const outgoing = new Map<string, string[]>();
    for (const edge of edges) {
        if (edge.source === edge.target) {
            continue;
        }
        const inc = incoming.get(edge.target) ?? [];
        inc.push(edge.source);
        incoming.set(edge.target, inc);
        const out = outgoing.get(edge.source) ?? [];
        out.push(edge.target);
        outgoing.set(edge.source, out);
    }

    const orderMap = (): Map<string, number> => {
        const m = new Map<string, number>();
        for (const list of layerLists) {
            list.forEach((id, idx) => m.set(id, idx));
        }
        return m;
    };

    const sortByNeighbor = (layer: string[], neighbors: Map<string, string[]>, pos: Map<string, number>): void => {
        layer.sort((a, b) => {
            const na = (neighbors.get(a) ?? []).filter((x) => pos.has(x));
            const nb = (neighbors.get(b) ?? []).filter((x) => pos.has(x));
            const ba = na.length ? na.reduce((s, x) => s + (pos.get(x) ?? 0), 0) / na.length : pos.get(a) ?? 0;
            const bb = nb.length ? nb.reduce((s, x) => s + (pos.get(x) ?? 0), 0) / nb.length : pos.get(b) ?? 0;
            return ba - bb || a.localeCompare(b);
        });
    };

    for (let pass = 0; pass < 4; pass++) {
        for (let i = 1; i < layerLists.length; i++) {
            sortByNeighbor(layerLists[i], incoming, orderMap());
        }
        for (let i = layerLists.length - 2; i >= 0; i--) {
            sortByNeighbor(layerLists[i], outgoing, orderMap());
        }
    }
}

function measureNodeDimensions(
    layerLists: readonly string[][],
    byId: ReadonlyMap<string, IGraphNode>
): { dims: Map<string, { w: number; h: number }>; maxRowW: number } {
    const dims = new Map<string, { w: number; h: number }>();
    let maxRowW = 0;
    for (const list of layerLists) {
        let rowW = 0;
        for (const id of list) {
            const node = byId.get(id)!;
            const labelW = estimateTextWidth(node.label, 7.6, 28);
            const subW = node.subtitle ? estimateTextWidth(node.subtitle.slice(0, 26), 6.2, 24) : 0;
            const w = Math.max(88, Math.min(220, Math.max(labelW, subW)));
            const h = node.subtitle ? 44 : 34;
            dims.set(id, { w, h });
            rowW += w;
        }
        maxRowW = Math.max(maxRowW, rowW + NODE_GAP_X * Math.max(0, list.length - 1));
    }
    return { dims, maxRowW };
}

function layoutGraphNodes(
    nodes: readonly IGraphNode[],
    edges: readonly IGraphEdge[],
    overrides?: Readonly<Record<string, INodePosition>>
): Map<string, IPlacedNode> {
    const layers = buildAcyclicLayers(nodes, edges);
    const maxLayer = Math.max(0, ...layers.values());
    const layerLists: string[][] = Array.from({ length: maxLayer + 1 }, () => []);
    const byId = new Map<string, IGraphNode>();
    for (const node of nodes) {
        byId.set(node.id, node);
        layerLists[layers.get(node.id) ?? 0].push(node.id);
    }

    reduceCrossings(layerLists, edges);
    const { dims, maxRowW } = measureNodeDimensions(layerLists, byId);
    const placed = new Map<string, IPlacedNode>();
    let y = PADDING;

    for (let li = 0; li < layerLists.length; li++) {
        const list = layerLists[li];
        const rowW = list.reduce((sum, id) => sum + dims.get(id)!.w, 0) + NODE_GAP_X * Math.max(0, list.length - 1);
        let x = PADDING + (maxRowW - rowW) / 2;
        let maxH = 34;
        for (const id of list) {
            const { w, h } = dims.get(id)!;
            const override = overrides?.[id];
            placed.set(id, { ...byId.get(id)!, x: override ? override.x : x, y: override ? override.y : y, width: w, height: h, layer: li });
            x += w + NODE_GAP_X;
            maxH = Math.max(maxH, h);
        }
        y += maxH + LAYER_GAP_Y;
    }
    return placed;
}

function renderEdgeSvg(src: IPlacedNode, tgt: IPlacedNode, edge: IGraphEdge): string {
    const cls = edge.kind === 'shift' ? 'gr-edge gr-shift' : edge.kind === 'goto' ? 'gr-edge gr-goto' : 'gr-edge';
    if (src.id === tgt.id) {
        const rx = src.x + src.width;
        const ry = src.y + src.height / 2;
        const d = `M${round(rx)},${round(ry - 8)}C${round(rx + 36)},${round(ry - 26)} ${round(rx + 36)},${round(ry + 26)} ${round(rx)},${round(ry + 8)}`;
        const lbl = edge.label
            ? svgText(rx + 30, ry + 3, edge.label, { class: 'gr-edge-label' })
            : '';
        return `${svgEl('path', { d, fill: 'none', class: cls, 'marker-end': 'url(#gr-arrow)' })}${lbl}`;
    }

    const x1 = src.x + src.width / 2;
    const y1 = src.y + src.height;
    const x2 = tgt.x + tgt.width / 2;
    const y2 = tgt.y;
    const backEdge = y2 < y1;
    const d = backEdge
        ? `M${round(x1)},${round(src.y)}C${round(x1 + 52)},${round(src.y - 36)} ${round(x2 + 52)},${round(y2 + tgt.height + 36)} ${round(x2)},${round(y2 + tgt.height)}`
        : `M${round(x1)},${round(y1)}C${round(x1)},${round((y1 + y2) / 2)} ${round(x2)},${round((y1 + y2) / 2)} ${round(x2)},${round(y2)}`;
    const lbl = edge.label
        ? svgText((x1 + x2) / 2 + (backEdge ? 26 : 0), (y1 + y2) / 2 - 4, edge.label, {
              'text-anchor': 'middle',
              class: 'gr-edge-label'
          })
        : '';
    return `${svgEl('path', { d, fill: 'none', class: cls, 'marker-end': 'url(#gr-arrow)' })}${lbl}`;
}

export function getGraphSvgStyles(): string {
    return [
        '.gr-edge { stroke: var(--vscode-editorLineNumber-foreground, #64748b); stroke-width: 1.4; opacity: 0.85; }',
        '.gr-shift { stroke: #0284c7; }',
        '.gr-goto { stroke: #7c3aed; }',
        '.gr-edge-label { font-family: ui-monospace, monospace; font-size: 10px; fill: var(--vscode-descriptionForeground, #334155); stroke: none; }',
        '.gr-node { cursor: grab; }',
        '.gr-node rect { fill: var(--vscode-editorWidget-background, #f8fafc); stroke: #2563eb; stroke-width: 1.5; }',
        '.gr-node.gr-terminal rect { stroke: #16a34a; }',
        '.gr-node.gr-imported rect { stroke: #64748b; stroke-dasharray: 4 2; }',
        '.gr-node.gr-start rect { stroke-width: 2.5; }',
        '.gr-node.gr-cycle rect { fill: rgba(220, 38, 38, 0.16); stroke: #dc2626; stroke-width: 2; }',
        '.gr-node.gr-conflict rect { fill: rgba(234, 88, 12, 0.18); stroke: #ea580c; stroke-width: 2.4; }',
        '.gr-node.gr-unreachable rect { stroke-dasharray: 5 3; opacity: 0.65; }',
        '.gr-node.gr-selected rect { stroke: #0ea5e9; stroke-width: 3; }',
        '.gr-node.gr-highlight rect { fill: rgba(234, 179, 8, 0.22); }',
        '.gr-label { font-family: var(--vscode-editor-font-family, ui-monospace, monospace); font-size: 12px; font-weight: 600; fill: var(--vscode-editor-foreground, #0f172a); }',
        '.gr-subtitle { font-family: ui-monospace, monospace; font-size: 9.5px; fill: var(--vscode-descriptionForeground, #475569); }'
    ].join('\n');
}

function graphNodeClasses(node: IPlacedNode, options: IGraphRenderOptions): string {
    const flags: Array<[boolean, string]> = [
        [node.kind.includes('terminal'), 'gr-terminal'],
        [node.kind.includes('imported'), 'gr-imported'],
        [Boolean(node.isStart), 'gr-start'],
        [Boolean(node.inCycle), 'gr-cycle'],
        [Boolean(node.hasConflict), 'gr-conflict'],
        [node.isReachable === false, 'gr-unreachable'],
        [options.selectedNodeId === node.id, 'gr-selected'],
        [Boolean(options.highlightedNodeIds?.has(node.id)), 'gr-highlight']
    ];
    return ['gr-node', ...flags.filter(([active]) => active).map(([, cls]) => cls)].join(' ');
}

function renderPlacedNode(node: IPlacedNode, options: IGraphRenderOptions): string {
    const badge = node.hasConflict ? '⚠ ' : node.inCycle ? '↻ ' : '';
    const subtitle = node.subtitle ? node.subtitle.slice(0, 26) : undefined;
    const inner = [
        svgEl('rect', { width: round(node.width), height: round(node.height), rx: 6, ry: 6 }),
        svgText(node.width / 2, subtitle ? 18 : 21, `${badge}${node.label}`, { 'text-anchor': 'middle', class: 'gr-label' }),
        subtitle ? svgText(node.width / 2, 34, subtitle, { 'text-anchor': 'middle', class: 'gr-subtitle' }) : ''
    ].join('');

    return svgEl(
        'g',
        {
            class: graphNodeClasses(node, options),
            transform: `translate(${round(node.x)},${round(node.y)})`,
            'data-node-id': node.id,
            'data-x': round(node.x),
            'data-y': round(node.y),
            'data-uri': node.uri ?? undefined,
            'data-line': node.line ?? undefined,
            'data-char': node.character ?? undefined,
            tabindex: '0',
            role: 'button',
            'aria-label': node.label
        },
        inner
    );
}

export function renderGraphSvg(
    nodes: readonly IGraphNode[],
    edges: readonly IGraphEdge[],
    options: IGraphRenderOptions = {}
): string {
    if (nodes.length === 0) {
        return svgEl(
            'svg',
            { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 320 80', width: 320, height: 80, role: 'img', 'aria-label': 'Empty graph' },
            svgText(160, 44, 'No nodes to display.', { 'text-anchor': 'middle', class: 'gr-subtitle' })
        );
    }

    const placed = layoutGraphNodes(nodes, edges, options.positionOverrides);
    const edgeSvgs = edges
        .map((edge) => {
            const src = placed.get(edge.source);
            const tgt = placed.get(edge.target);
            return src && tgt ? renderEdgeSvg(src, tgt, edge) : '';
        })
        .join('');

    let maxX = 320;
    let maxY = 120;
    const nodeSvgs: string[] = [];
    for (const node of placed.values()) {
        maxX = Math.max(maxX, node.x + node.width + PADDING + 44);
        maxY = Math.max(maxY, node.y + node.height + PADDING + 24);
        nodeSvgs.push(renderPlacedNode(node, options));
    }

    const defs = `<defs><marker id="gr-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,1 L10,5 L0,9 z" fill="#64748b"/></marker></defs>`;
    return svgEl(
        'svg',
        {
            xmlns: 'http://www.w3.org/2000/svg',
            viewBox: `0 0 ${round(maxX)} ${round(maxY)}`,
            width: round(maxX),
            height: round(maxY),
            role: 'img',
            'aria-label': options.title ?? 'Lark grammar graph'
        },
        `<style>${getGraphSvgStyles()}</style>${defs}${edgeSvgs}${nodeSvgs.join('')}`
    );
}

export function exportGraphDot(
    nodes: readonly IGraphNode[],
    edges: readonly IGraphEdge[],
    graphName = 'LarkGraph'
): string {
    const safeName = graphName.replace(/[^A-Za-z0-9_]/g, '_') || 'LarkGraph';
    const lines = [`digraph ${safeName} {`, '  rankdir=TB;', '  node [shape=box, fontname="monospace"];'];
    for (const node of nodes) {
        const attrs: string[] = [`label=${dotQuote(node.label)}`];
        if (node.hasConflict) {
            attrs.push('color="#ea580c"', 'style=filled', 'fillcolor="#fff7ed"');
        } else if (node.inCycle) {
            attrs.push('color="#dc2626"', 'style=filled', 'fillcolor="#fef2f2"');
        } else if (node.isReachable === false) {
            attrs.push('style=dashed');
        }
        lines.push(`  ${dotQuote(node.id)} [${attrs.join(', ')}];`);
    }
    for (const edge of edges) {
        const attr = edge.label ? ` [label=${dotQuote(edge.label)}]` : '';
        lines.push(`  ${dotQuote(edge.source)} -> ${dotQuote(edge.target)}${attr};`);
    }
    lines.push('}');
    return `${lines.join('\n')}\n`;
}
