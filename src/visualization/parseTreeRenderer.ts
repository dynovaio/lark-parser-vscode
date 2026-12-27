import type { ILarkParseTreeNode } from './types';
import { dotQuote, escapeXml, estimateTextWidth, round, svgEl, svgText } from './xml';

export interface IParseTreeRenderOptions {
    layoutMode?: 'compact' | 'cluster';
    orientation?: 'vertical' | 'horizontal';
    collapsedIds?: ReadonlySet<string>;
    selectedAmbigBranches?: Readonly<Record<string, number>>;
    showAllAmbigBranches?: boolean;
}

interface IPositionedNode {
    node: ILarkParseTreeNode;
    x: number;
    y: number;
    width: number;
    height: number;
    depth: number;
    isCollapsed: boolean;
    hiddenChildrenCount: number;
    activeAmbigIndex?: number;
    ambigTotal?: number;
    children: IPositionedNode[];
}

const NODE_H = 32;
const SIBLING_GAP = 16;
const LEVEL_GAP = 54;
const PADDING = 24;

function nodeLabel(node: ILarkParseTreeNode): string {
    if (node.kind === 'token') {
        return node.value !== undefined ? `${node.label}: ${node.value}` : node.label;
    }
    if (node.kind === 'ambig') {
        return `_ambig (${node.ambiguityCount ?? node.children?.length ?? 0})`;
    }
    return node.label;
}

function getVisibleChildren(
    node: ILarkParseTreeNode,
    opts: IParseTreeRenderOptions
): { visible: ILarkParseTreeNode[]; activeIndex?: number; total?: number } {
    const raw = node.children ?? [];
    if (opts.collapsedIds?.has(node.id) && raw.length > 0) {
        return { visible: [] };
    }
    if (node.kind === 'ambig' && raw.length > 0) {
        if (opts.showAllAmbigBranches) {
            return { visible: raw, activeIndex: -1, total: raw.length };
        }
        const requested = opts.selectedAmbigBranches?.[node.id] ?? 0;
        const idx = ((requested % raw.length) + raw.length) % raw.length;
        return { visible: [raw[idx]], activeIndex: idx, total: raw.length };
    }
    return { visible: raw };
}

function measureTree(
    node: ILarkParseTreeNode,
    depth: number,
    opts: IParseTreeRenderOptions
): IPositionedNode {
    const label = nodeLabel(node);
    const extra = node.kind === 'ambig' ? 42 : 0;
    const width = Math.max(54, estimateTextWidth(label, 7.2, 22 + extra));
    const { visible, activeIndex, total } = getVisibleChildren(node, opts);
    const children = visible.map((child) => measureTree(child, depth + 1, opts));

    return {
        node,
        x: 0,
        y: 0,
        width,
        height: NODE_H,
        depth,
        isCollapsed: Boolean(opts.collapsedIds?.has(node.id)),
        hiddenChildrenCount: (node.children?.length ?? 0) - visible.length,
        activeAmbigIndex: activeIndex,
        ambigTotal: total,
        children
    };
}

function maxTreeDepth(pos: IPositionedNode): number {
    if (pos.children.length === 0) {
        return pos.depth;
    }
    return Math.max(...pos.children.map(maxTreeDepth));
}

function assignVerticalCoords(pos: IPositionedNode, startX: number, maxDepth: number, cluster: boolean): number {
    if (pos.children.length === 0) {
        const effectiveDepth = cluster && pos.node.kind !== 'rule' && pos.node.kind !== 'ambig' ? maxDepth : pos.depth;
        pos.x = startX;
        pos.y = effectiveDepth * (NODE_H + LEVEL_GAP);
        return startX + pos.width;
    }

    let cursorX = startX;
    for (let i = 0; i < pos.children.length; i++) {
        cursorX = assignVerticalCoords(pos.children[i], cursorX, maxDepth, cluster);
        if (i < pos.children.length - 1) {
            cursorX += SIBLING_GAP;
        }
    }

    const firstChild = pos.children[0];
    const lastChild = pos.children[pos.children.length - 1];
    const childrenMid = (firstChild.x + lastChild.x + lastChild.width) / 2;
    pos.x = childrenMid - pos.width / 2;
    pos.y = pos.depth * (NODE_H + LEVEL_GAP);

    const rightEdge = Math.max(cursorX, pos.x + pos.width);
    if (pos.x < startX) {
        const shift = startX - pos.x;
        shiftSubtree(pos, shift, 0);
        return rightEdge + shift;
    }
    return rightEdge;
}

function assignHorizontalCoords(pos: IPositionedNode, startY: number, maxDepth: number, cluster: boolean): number {
    if (pos.children.length === 0) {
        const effectiveDepth = cluster && pos.node.kind !== 'rule' && pos.node.kind !== 'ambig' ? maxDepth : pos.depth;
        pos.x = effectiveDepth * 155;
        pos.y = startY;
        return startY + pos.height;
    }

    let cursorY = startY;
    for (let i = 0; i < pos.children.length; i++) {
        cursorY = assignHorizontalCoords(pos.children[i], cursorY, maxDepth, cluster);
        if (i < pos.children.length - 1) {
            cursorY += SIBLING_GAP;
        }
    }

    const first = pos.children[0];
    const last = pos.children[pos.children.length - 1];
    const midY = (first.y + last.y + last.height) / 2;
    pos.y = midY - pos.height / 2;
    pos.x = pos.depth * 155;
    return Math.max(cursorY, pos.y + pos.height);
}

function shiftSubtree(pos: IPositionedNode, dx: number, dy: number): void {
    pos.x += dx;
    pos.y += dy;
    for (const child of pos.children) {
        shiftSubtree(child, dx, dy);
    }
}

function collectBounds(pos: IPositionedNode): { maxX: number; maxY: number } {
    let maxX = pos.x + pos.width;
    let maxY = pos.y + pos.height;
    for (const child of pos.children) {
        const sub = collectBounds(child);
        maxX = Math.max(maxX, sub.maxX);
        maxY = Math.max(maxY, sub.maxY);
    }
    return { maxX, maxY };
}

function renderEdge(parent: IPositionedNode, child: IPositionedNode, horizontal: boolean): string {
    if (horizontal) {
        const x1 = parent.x + parent.width;
        const y1 = parent.y + parent.height / 2;
        const x2 = child.x;
        const y2 = child.y + child.height / 2;
        const mx = (x1 + x2) / 2;
        return svgEl('path', {
            d: `M${round(x1)},${round(y1)}C${round(mx)},${round(y1)} ${round(mx)},${round(y2)} ${round(x2)},${round(y2)}`,
            fill: 'none',
            class: 'pt-edge'
        });
    }
    const x1 = parent.x + parent.width / 2;
    const y1 = parent.y + parent.height;
    const x2 = child.x + child.width / 2;
    const y2 = child.y;
    const my = (y1 + y2) / 2;
    return svgEl('path', {
        d: `M${round(x1)},${round(y1)}C${round(x1)},${round(my)} ${round(x2)},${round(my)} ${round(x2)},${round(y2)}`,
        fill: 'none',
        class: 'pt-edge'
    });
}

function nodeCssClass(node: ILarkParseTreeNode): string {
    if (node.kind === 'ambig') {
        return 'pt-ambig';
    }
    if (node.kind === 'token') {
        return 'pt-token';
    }
    if (node.kind === 'none') {
        return 'pt-none';
    }
    return node.isAlias ? 'pt-alias' : 'pt-rule';
}

function buildAmbigBadge(pos: IPositionedNode): string {
    const { node: n, ambigTotal, activeAmbigIndex } = pos;
    if (n.kind !== 'ambig' || !ambigTotal || ambigTotal <= 1 || activeAmbigIndex === undefined || activeAmbigIndex < 0) {
        return '';
    }
    const label = `${activeAmbigIndex + 1}/${ambigTotal}`;
    const badge = svgEl('rect', {
        x: round(pos.x + pos.width - 36),
        y: round(pos.y - 10),
        width: 38,
        height: 16,
        rx: 8,
        class: 'pt-ambig-badge'
    });
    const badgeText = svgText(pos.x + pos.width - 17, pos.y + 1, `⇄ ${label}`, {
        'text-anchor': 'middle',
        class: 'pt-ambig-badge-text'
    });
    return svgEl(
        'g',
        {
            class: 'pt-ambig-cycle',
            'data-ambig-id': n.id,
            'data-ambig-count': String(ambigTotal),
            'data-ambig-index': String(activeAmbigIndex),
            role: 'button',
            tabindex: '0',
            'aria-label': `Cycle ambiguous branch ${label}`
        },
        `${badge}${badgeText}`
    );
}

function renderNode(pos: IPositionedNode): string {
    const n = pos.node;
    const cls = nodeCssClass(n);
    const radius = n.kind === 'token' ? 14 : 6;
    const loc = n.grammarLocation;
    const attrs: Record<string, string | number | undefined> = {
        class: `pt-node ${cls}`,
        'data-node-id': n.id,
        'data-node-kind': n.kind,
        'data-start-offset': n.startOffset ?? undefined,
        'data-end-offset': n.endOffset ?? undefined,
        'data-grammar-uri': loc?.uri ?? undefined,
        'data-grammar-line': loc?.range.start.line ?? undefined,
        'data-grammar-char': loc?.range.start.character ?? undefined,
        tabindex: '0',
        role: 'button',
        'aria-label': nodeLabel(n)
    };
    const rect = svgEl('rect', { x: round(pos.x), y: round(pos.y), width: round(pos.width), height: round(pos.height), rx: radius, ry: radius, class: cls });
    const text = svgText(pos.x + pos.width / 2, pos.y + pos.height / 2 + 4, nodeLabel(n), { 'text-anchor': 'middle', class: 'pt-label' });
    const collapsedHint = pos.isCollapsed && pos.hiddenChildrenCount > 0
        ? svgText(pos.x + pos.width / 2, pos.y + pos.height + 12, `+${pos.hiddenChildrenCount}`, { 'text-anchor': 'middle', class: 'pt-collapsed-hint' })
        : '';
    return svgEl('g', attrs, `${rect}${text}${buildAmbigBadge(pos)}${collapsedHint}`);
}

function collectSvgParts(pos: IPositionedNode, horizontal: boolean, edges: string[], nodes: string[]): void {
    nodes.push(renderNode(pos));
    for (const child of pos.children) {
        edges.push(renderEdge(pos, child, horizontal));
        collectSvgParts(child, horizontal, edges, nodes);
    }
}

export function getParseTreeSvgStyles(): string {
    return [
        '.pt-edge { stroke: var(--vscode-editorLineNumber-foreground, #64748b); stroke-width: 1.4; }',
        '.pt-node { cursor: pointer; }',
        '.pt-node:focus-visible rect { stroke: var(--vscode-focusBorder, #2563eb); stroke-width: 2.4; }',
        'rect.pt-rule { fill: var(--vscode-editorWidget-background, #f1f5f9); stroke: #2563eb; stroke-width: 1.4; }',
        'rect.pt-alias { fill: rgba(79, 70, 229, 0.16); stroke: #4f46e5; stroke-width: 1.4; stroke-dasharray: 4 2; }',
        'rect.pt-token { fill: rgba(22, 163, 74, 0.16); stroke: #16a34a; stroke-width: 1.4; }',
        'rect.pt-ambig { fill: rgba(217, 119, 6, 0.18); stroke: #d97706; stroke-width: 2; }',
        'rect.pt-none { fill: rgba(100, 116, 139, 0.16); stroke: #94a3b8; stroke-dasharray: 3 3; }',
        '.pt-label { font-family: var(--vscode-editor-font-family, ui-monospace, monospace); font-size: 11.5px; fill: var(--vscode-editor-foreground, #0f172a); stroke: none; }',
        '.pt-ambig-badge { fill: #d97706; cursor: pointer; stroke: none; }',
        '.pt-ambig-badge-text { font-family: system-ui, sans-serif; font-size: 9.5px; fill: #ffffff; font-weight: 600; stroke: none; }',
        '.pt-collapsed-hint { font-family: system-ui, sans-serif; font-size: 10px; fill: var(--vscode-descriptionForeground, #64748b); stroke: none; }'
    ].join('\n');
}

export function renderParseTreeSvg(
    root: ILarkParseTreeNode,
    options: IParseTreeRenderOptions = {}
): string {
    const cluster = options.layoutMode === 'cluster';
    const horizontal = options.orientation === 'horizontal';
    const measured = measureTree(root, 0, options);
    const maxDepth = maxTreeDepth(measured);
    if (horizontal) {
        assignHorizontalCoords(measured, 0, maxDepth, cluster);
    } else {
        assignVerticalCoords(measured, 0, maxDepth, cluster);
    }
    shiftSubtree(measured, PADDING, PADDING + 8);

    const bounds = collectBounds(measured);
    const width = bounds.maxX + PADDING;
    const height = bounds.maxY + PADDING;
    const edges: string[] = [];
    const nodes: string[] = [];
    collectSvgParts(measured, horizontal, edges, nodes);

    return svgEl(
        'svg',
        {
            xmlns: 'http://www.w3.org/2000/svg',
            viewBox: `0 0 ${round(width)} ${round(height)}`,
            width: round(width),
            height: round(height),
            role: 'img',
            'aria-label': `Parse tree rooted at ${root.label}`
        },
        `<style>${getParseTreeSvgStyles()}</style>${edges.join('')}${nodes.join('')}`
    );
}

export function exportParseTreeJson(root: ILarkParseTreeNode): string {
    return `${JSON.stringify(root, null, 2)}\n`;
}

export function exportParseTreeDot(
    root: ILarkParseTreeNode,
    options: IParseTreeRenderOptions = {}
): string {
    const rankdir = options.orientation === 'horizontal' ? 'LR' : 'TB';
    const lines: string[] = ['digraph LarkParseTree {', `  rankdir=${rankdir};`, '  node [fontname="monospace"];'];
    const visit = (node: ILarkParseTreeNode): void => {
        const shape = node.kind === 'token' ? 'ellipse' : node.kind === 'ambig' ? 'diamond' : 'box';
        const style = node.isAlias ? ', style=dashed' : node.kind === 'ambig' ? ', style=filled, fillcolor="#fef3c7"' : '';
        lines.push(`  ${dotQuote(node.id)} [label=${dotQuote(nodeLabel(node))}, shape=${shape}${style}];`);
        const { visible } = getVisibleChildren(node, options);
        for (const child of visible) {
            lines.push(`  ${dotQuote(node.id)} -> ${dotQuote(child.id)};`);
            visit(child);
        }
    };
    visit(root);
    lines.push('}');
    return `${lines.join('\n')}\n`;
}

export function escapeParseTreeLabel(text: string): string {
    return escapeXml(text);
}
