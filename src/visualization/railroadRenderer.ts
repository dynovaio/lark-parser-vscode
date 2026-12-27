import type {
    ILarkRailroadDiagram,
    IRailroadAliasNode,
    IRailroadChoiceNode,
    IRailroadOneOrMoreNode,
    IRailroadOptionalNode,
    IRailroadRepeatNode,
    IRailroadSequenceNode,
    IRailroadTemplateCallNode,
    IRailroadZeroOrMoreNode,
    RailroadNode
} from './types';
import { escapeXml, estimateTextWidth, round, svgEl, svgText } from './xml';

export interface IRailroadBox {
    width: number;
    height: number;
    entryY: number;
    exitY: number;
    svg: string;
}

export interface IRailroadRenderOptions {
    expandTemplates?: boolean;
}

const GAP_X = 18;
const GAP_Y = 12;
const BOX_HEIGHT = 28;
const CHAR_W = 7.6;
const PAD_X = 14;
const ARC = 10;
const RAIL_STROKE = 'var(--lark-rr-rail, var(--vscode-editorLineNumber-foreground, #64748b))';

function translate(x: number, y: number, body: string): string {
    return `<g transform="translate(${round(x)},${round(y)})">${body}</g>`;
}

function railPath(d: string, extraClass?: string): string {
    return svgEl('path', {
        d,
        fill: 'none',
        class: extraClass ? `rr-rail ${extraClass}` : 'rr-rail'
    });
}

function hLine(x1: number, x2: number, y: number): string {
    return railPath(`M${round(x1)},${round(y)}H${round(x2)}`);
}

function makeTerminalBox(label: string, cssClass: string, radius: number, extra: Record<string, string | undefined> = {}): IRailroadBox {
    const width = Math.max(36, estimateTextWidth(label, CHAR_W, PAD_X * 2));
    const rect = svgEl('rect', {
        x: 0,
        y: 0,
        width,
        height: BOX_HEIGHT,
        rx: radius,
        ry: radius,
        class: cssClass
    });
    const text = svgText(width / 2, BOX_HEIGHT / 2 + 4, label, {
        'text-anchor': 'middle',
        class: 'rr-label'
    });
    const inner = extra.title
        ? `${svgEl('title', {}, escapeXml(extra.title))}${rect}${text}`
        : `${rect}${text}`;
    const attrs: Record<string, string | undefined> = { class: `rr-node ${cssClass}` };
    for (const [k, v] of Object.entries(extra)) {
        if (k !== 'title' && v !== undefined) {
            attrs[k] = v;
        }
    }
    return {
        width,
        height: BOX_HEIGHT,
        entryY: BOX_HEIGHT / 2,
        exitY: BOX_HEIGHT / 2,
        svg: svgEl('g', attrs, inner)
    };
}

function layoutEmpty(): IRailroadBox {
    const width = 34;
    const midY = BOX_HEIGHT / 2;
    const body = `${hLine(0, width, midY)}${svgText(width / 2, midY - 4, 'ε', {
        'text-anchor': 'middle',
        class: 'rr-empty-label'
    })}`;
    return { width, height: BOX_HEIGHT, entryY: midY, exitY: midY, svg: body };
}

function layoutLeaf(node: RailroadNode): IRailroadBox {
    if (node.type === 'literal') {
        const display = node.caseInsensitive ? `"${node.value}" i` : `"${node.value}"`;
        return makeTerminalBox(display, 'rr-literal', 14);
    }
    if (node.type === 'regex') {
        return makeTerminalBox(`/${node.pattern}/${node.flags}`, 'rr-regex', 6);
    }
    if (node.type === 'char_range') {
        return makeTerminalBox(`"${node.start}".."${node.end}"`, 'rr-char-range', 8);
    }
    if (node.type === 'terminal') {
        const cls = node.isStdlib ? 'rr-terminal rr-stdlib' : 'rr-terminal';
        return makeTerminalBox(node.name, cls, 8, {
            'data-symbol': node.name,
            'data-kind': 'terminal',
            'data-target-uri': node.targetUri ?? undefined,
            'data-target-line': node.targetRange ? String(node.targetRange.start.line) : undefined,
            'data-target-char': node.targetRange ? String(node.targetRange.start.character) : undefined,
            title: node.isStdlib ? `${node.name} (stdlib terminal)` : node.name
        });
    }
    if (node.type === 'nonterminal') {
        return makeTerminalBox(node.name, 'rr-nonterminal', 3, {
            'data-symbol': node.name,
            'data-kind': 'rule',
            'data-target-uri': node.targetUri ?? undefined,
            'data-target-line': node.targetRange ? String(node.targetRange.start.line) : undefined,
            'data-target-char': node.targetRange ? String(node.targetRange.start.character) : undefined,
            tabindex: '0',
            role: 'button',
            'aria-label': `Rule ${node.name}`,
            title: `Click to expand ${node.name}, Ctrl/Cmd+Click to jump to definition`
        });
    }
    return layoutEmpty();
}

function layoutSequence(node: IRailroadSequenceNode, opts: IRailroadRenderOptions): IRailroadBox {
    if (node.items.length === 0) {
        return layoutEmpty();
    }
    const boxes = node.items.map((item) => layoutNode(item, opts));
    const maxEntry = Math.max(...boxes.map((b) => b.entryY));
    const maxBelow = Math.max(...boxes.map((b) => b.height - b.entryY));
    const totalWidth =
        boxes.reduce((sum, b) => sum + b.width, 0) + GAP_X * Math.max(0, boxes.length - 1);

    const parts: string[] = [];
    let x = 0;
    for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        const y = maxEntry - box.entryY;
        parts.push(translate(x, y, box.svg));
        if (i < boxes.length - 1) {
            parts.push(hLine(x + box.width, x + box.width + GAP_X, maxEntry));
        }
        x += box.width + GAP_X;
    }

    return {
        width: totalWidth,
        height: maxEntry + maxBelow,
        entryY: maxEntry,
        exitY: maxEntry,
        svg: parts.join('')
    };
}

function layoutChoice(node: IRailroadChoiceNode, opts: IRailroadRenderOptions): IRailroadBox {
    if (node.branches.length === 0) {
        return layoutEmpty();
    }
    if (node.branches.length === 1) {
        return layoutNode(node.branches[0], opts);
    }

    const boxes = node.branches.map((branch) => layoutNode(branch, opts));
    const innerWidth = Math.max(...boxes.map((b) => b.width));
    const branchPad = ARC * 2;
    const width = innerWidth + branchPad * 2;
    const totalHeight =
        boxes.reduce((sum, b) => sum + b.height, 0) + GAP_Y * (boxes.length - 1);
    const trunkY = boxes[0].entryY;

    const parts: string[] = [];
    let y = 0;
    for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        const bx = (width - box.width) / 2;
        const railY = y + box.entryY;
        parts.push(translate(bx, y, box.svg));

        if (i === 0) {
            parts.push(hLine(0, bx, railY));
            parts.push(hLine(bx + box.width, width, railY));
        } else {
            const leftCurve = `M0,${round(trunkY)}C${round(ARC)},${round(trunkY)} ${round(ARC)},${round(railY)} ${round(branchPad)},${round(railY)}H${round(bx)}`;
            const rightCurve = `M${round(bx + box.width)},${round(railY)}H${round(width - branchPad)}C${round(width - ARC)},${round(railY)} ${round(width - ARC)},${round(trunkY)} ${round(width)},${round(trunkY)}`;
            parts.push(railPath(leftCurve));
            parts.push(railPath(rightCurve));
        }
        y += box.height + GAP_Y;
    }

    return { width, height: totalHeight, entryY: trunkY, exitY: trunkY, svg: parts.join('') };
}

function layoutOptional(node: IRailroadOptionalNode, opts: IRailroadRenderOptions): IRailroadBox {
    const inner = layoutNode(node.item, opts);
    const bypassOffset = 18;
    const sidePad = ARC * 2;
    const width = inner.width + sidePad * 2;
    const trunkY = bypassOffset;
    const itemY = bypassOffset + 6;
    const itemRailY = itemY + inner.entryY;
    const bypassY = 6;

    const bypass = `M0,${round(trunkY)}C${round(ARC)},${round(trunkY)} ${round(ARC)},${round(bypassY)} ${round(sidePad)},${round(bypassY)}H${round(width - sidePad)}C${round(width - ARC)},${round(bypassY)} ${round(width - ARC)},${round(trunkY)} ${round(width)},${round(trunkY)}`;
    const leftIn = `M0,${round(trunkY)}C${round(ARC)},${round(trunkY)} ${round(ARC)},${round(itemRailY)} ${round(sidePad)},${round(itemRailY)}`;
    const rightOut = `M${round(sidePad + inner.width)},${round(itemRailY)}C${round(width - ARC)},${round(itemRailY)} ${round(width - ARC)},${round(trunkY)} ${round(width)},${round(trunkY)}`;

    return {
        width,
        height: itemY + inner.height,
        entryY: trunkY,
        exitY: trunkY,
        svg: `${railPath(bypass)}${railPath(leftIn)}${railPath(rightOut)}${translate(sidePad, itemY, inner.svg)}`
    };
}

function layoutLoop(
    node: IRailroadOneOrMoreNode | IRailroadZeroOrMoreNode,
    opts: IRailroadRenderOptions,
    allowZero: boolean
): IRailroadBox {
    const inner = layoutNode(node.item, opts);
    const sep = node.separator ? layoutNode(node.separator, opts) : undefined;
    const contentW = Math.max(inner.width, sep ? sep.width : 0);
    const sidePad = ARC * 2;
    const width = contentW + sidePad * 2;
    const topPad = allowZero ? 18 : 4;
    const itemY = topPad + (allowZero ? 6 : 0);
    const trunkY = itemY + inner.entryY;
    const innerX = (width - inner.width) / 2;

    const parts: string[] = [
        hLine(0, innerX, trunkY),
        translate(innerX, itemY, inner.svg),
        hLine(innerX + inner.width, width, trunkY)
    ];

    if (allowZero) {
        const bypassY = 6;
        parts.push(
            railPath(
                `M0,${round(trunkY)}C${round(ARC)},${round(trunkY)} ${round(ARC)},${round(bypassY)} ${round(sidePad)},${round(bypassY)}H${round(width - sidePad)}C${round(width - ARC)},${round(bypassY)} ${round(width - ARC)},${round(trunkY)} ${round(width)},${round(trunkY)}`
            )
        );
    }

    const loopGap = 14;
    const returnY = sep ? itemY + inner.height + loopGap + sep.entryY : itemY + inner.height + loopGap;
    const loopLeftX = ARC;
    const loopRightX = width - ARC;

    if (sep) {
        const sepX = (width - sep.width) / 2;
        const sepY = itemY + inner.height + loopGap;
        parts.push(
            railPath(`M${round(loopRightX)},${round(trunkY)}Q${round(loopRightX)},${round(returnY)} ${round(loopRightX - ARC)},${round(returnY)}H${round(sepX + sep.width)}`),
            translate(sepX, sepY, sep.svg),
            railPath(`M${round(sepX)},${round(returnY)}H${round(loopLeftX + ARC)}Q${round(loopLeftX)},${round(returnY)} ${round(loopLeftX)},${round(trunkY)}`)
        );
    } else {
        parts.push(
            railPath(`M${round(loopRightX)},${round(trunkY)}Q${round(loopRightX)},${round(returnY)} ${round(loopRightX - ARC)},${round(returnY)}H${round(loopLeftX + ARC)}Q${round(loopLeftX)},${round(returnY)} ${round(loopLeftX)},${round(trunkY)}`)
        );
    }

    const arrowX = width / 2;
    if (!sep) {
        parts.push(
            svgEl('path', {
                d: `M${round(arrowX + 4)},${round(returnY - 3)}L${round(arrowX - 2)},${round(returnY)}L${round(arrowX + 4)},${round(returnY + 3)}`,
                fill: 'none',
                class: 'rr-rail'
            })
        );
    }

    const height = sep ? itemY + inner.height + loopGap + sep.height + 4 : returnY + 8;
    return { width, height, entryY: trunkY, exitY: trunkY, svg: parts.join('') };
}

function layoutRepeat(node: IRailroadRepeatNode, opts: IRailroadRenderOptions): IRailroadBox {
    const inner = layoutNode(node.item, opts);
    const badge = node.max === null ? `× ${node.min}..∞` : node.min === node.max ? `× ${node.min}` : `× ${node.min}..${node.max}`;
    const topPad = 18;
    const sidePad = 8;
    const badgeW = estimateTextWidth(badge, 6.8, 12);
    const width = Math.max(inner.width + sidePad * 2, badgeW + 12);
    const innerX = (width - inner.width) / 2;
    const height = inner.height + topPad + 6;
    const trunkY = topPad + inner.entryY;

    const frame = svgEl('rect', {
        x: 2,
        y: topPad - 4,
        width: width - 4,
        height: inner.height + 8,
        rx: 6,
        ry: 6,
        class: 'rr-repeat-frame'
    });
    const label = svgText(width / 2, topPad - 7, badge, {
        'text-anchor': 'middle',
        class: 'rr-badge-text'
    });

    return {
        width,
        height,
        entryY: trunkY,
        exitY: trunkY,
        svg: `${frame}${label}${hLine(0, innerX, trunkY)}${translate(innerX, topPad, inner.svg)}${hLine(innerX + inner.width, width, trunkY)}`
    };
}

function layoutTemplateCall(node: IRailroadTemplateCallNode, opts: IRailroadRenderOptions): IRailroadBox {
    const shouldExpand = opts.expandTemplates !== false && node.expanded !== null;
    if (!shouldExpand || !node.expanded) {
        const argLabels = node.arguments.map(summarizeNode).join(', ');
        return makeTerminalBox(`${node.template}{${argLabels}}`, 'rr-template-compact', 6, {
            'data-symbol': node.template,
            'data-kind': 'rule'
        });
    }
    const inner = layoutNode(node.expanded, opts);
    const padX = 12;
    const topPad = 20;
    const width = Math.max(inner.width + padX * 2, estimateTextWidth(`${node.template}{...}`, 6.8, 20));
    const innerX = (width - inner.width) / 2;
    const height = inner.height + topPad + 8;
    const trunkY = topPad + inner.entryY;
    const frame = svgEl('rect', {
        x: 2,
        y: 12,
        width: width - 4,
        height: inner.height + 14,
        rx: 6,
        ry: 6,
        class: 'rr-template-frame'
    });
    const label = svgText(10, 9, `${node.template}{${node.arguments.map(summarizeNode).join(', ')}}`, {
        class: 'rr-badge-text'
    });
    return {
        width,
        height,
        entryY: trunkY,
        exitY: trunkY,
        svg: `${frame}${label}${hLine(0, innerX, trunkY)}${translate(innerX, topPad, inner.svg)}${hLine(innerX + inner.width, width, trunkY)}`
    };
}

function layoutAlias(node: IRailroadAliasNode, opts: IRailroadRenderOptions): IRailroadBox {
    const inner = layoutNode(node.item, opts);
    const aliasText = `→ ${node.name}`;
    const aliasW = estimateTextWidth(aliasText, 7, 16);
    const gap = 10;
    const width = inner.width + gap + aliasW;
    const aliasY = inner.entryY - 12;
    const pill = svgEl('rect', {
        x: inner.width + gap,
        y: aliasY,
        width: aliasW,
        height: 24,
        rx: 12,
        ry: 12,
        class: 'rr-alias'
    });
    const label = svgText(inner.width + gap + aliasW / 2, inner.entryY + 4, aliasText, {
        'text-anchor': 'middle',
        class: 'rr-alias-label'
    });
    return {
        width,
        height: Math.max(inner.height, aliasY + 24),
        entryY: inner.entryY,
        exitY: inner.entryY,
        svg: `${translate(0, 0, inner.svg)}${hLine(inner.width, inner.width + gap, inner.entryY)}${pill}${label}`
    };
}

function summarizeNode(node: RailroadNode): string {
    if (node.type === 'literal') {
        return `"${node.value}"`;
    }
    if (node.type === 'regex') {
        return `/${node.pattern}/${node.flags}`;
    }
    if (node.type === 'nonterminal' || node.type === 'terminal') {
        return node.name;
    }
    if (node.type === 'char_range') {
        return `"${node.start}".."${node.end}"`;
    }
    if (node.type === 'template_call') {
        return `${node.template}{...}`;
    }
    return node.type;
}

export function layoutNode(node: RailroadNode, options: IRailroadRenderOptions = {}): IRailroadBox {
    switch (node.type) {
        case 'sequence':
            return layoutSequence(node, options);
        case 'choice':
            return layoutChoice(node, options);
        case 'optional':
            return layoutOptional(node, options);
        case 'one_or_more':
            return layoutLoop(node, options, false);
        case 'zero_or_more':
            return layoutLoop(node, options, true);
        case 'repeat':
            return layoutRepeat(node, options);
        case 'template_call':
            return layoutTemplateCall(node, options);
        case 'alias':
            return layoutAlias(node, options);
        default:
            return layoutLeaf(node);
    }
}

export function getRailroadSvgStyles(): string {
    return [
        `.rr-rail { stroke: ${RAIL_STROKE}; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }`,
        `.rr-label { font-family: var(--vscode-editor-font-family, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 12px; fill: var(--lark-rr-fg, var(--vscode-editor-foreground, #1e293b)); }`,
        `.rr-empty-label { font-family: var(--vscode-editor-font-family, ui-monospace, monospace); font-size: 11px; fill: var(--vscode-descriptionForeground, #64748b); }`,
        `.rr-literal { fill: var(--lark-rr-literal-bg, var(--vscode-textCodeBlock-background, #e0f2fe)); stroke: var(--lark-rr-literal-border, #0284c7); stroke-width: 1.4; }`,
        `.rr-regex { fill: var(--lark-rr-regex-bg, #fef3c7); stroke: var(--lark-rr-regex-border, #d97706); stroke-width: 1.4; }`,
        `.rr-char-range { fill: var(--lark-rr-range-bg, #ede9fe); stroke: var(--lark-rr-range-border, #7c3aed); stroke-width: 1.4; }`,
        `.rr-terminal { fill: var(--lark-rr-term-bg, var(--vscode-badge-background, #dcfce7)); stroke: var(--lark-rr-term-border, #16a34a); stroke-width: 1.4; cursor: pointer; }`,
        `.rr-stdlib { stroke-dasharray: 4 2; }`,
        `.rr-nonterminal { fill: var(--lark-rr-rule-bg, var(--vscode-editorWidget-background, #f1f5f9)); stroke: var(--lark-rr-rule-border, var(--vscode-focusBorder, #2563eb)); stroke-width: 1.5; cursor: pointer; }`,
        `.rr-nonterminal:focus-visible { outline: 2px solid var(--vscode-focusBorder, #2563eb); outline-offset: 2px; }`,
        `.rr-nonterminal:hover rect { stroke-width: 2.3; }`,
        `.rr-template-compact { fill: var(--lark-rr-tpl-bg, #fae8ff); stroke: var(--lark-rr-tpl-border, #a21caf); stroke-width: 1.4; stroke-dasharray: 3 2; cursor: pointer; }`,
        `.rr-template-frame { fill: rgba(162, 28, 175, 0.06); stroke: var(--lark-rr-tpl-border, #a21caf); stroke-width: 1.2; stroke-dasharray: 5 3; }`,
        `.rr-repeat-frame { fill: rgba(100, 116, 139, 0.06); stroke: ${RAIL_STROKE}; stroke-width: 1.2; stroke-dasharray: 4 3; }`,
        `.rr-badge-text { font-family: var(--vscode-font-family, system-ui, sans-serif); font-size: 10.5px; fill: var(--vscode-descriptionForeground, #475569); }`,
        `.rr-alias { fill: var(--lark-rr-alias-bg, #e2e8f0); stroke: ${RAIL_STROKE}; stroke-width: 1.1; }`,
        `.rr-alias-label { font-family: var(--vscode-editor-font-family, ui-monospace, monospace); font-size: 11px; fill: var(--lark-rr-fg, var(--vscode-editor-foreground, #0f172a)); }`,
        `.rr-start-dot, .rr-end-dot { fill: ${RAIL_STROKE}; }`,
        `.rr-header { font-family: var(--vscode-editor-font-family, ui-monospace, monospace); font-size: 13px; font-weight: 600; fill: var(--vscode-editor-foreground, #0f172a); }`
    ].join('\n');
}

export function layoutRailroadDiagram(
    diagram: ILarkRailroadDiagram,
    options: IRailroadRenderOptions = {}
): IRailroadBox {
    const inner = layoutNode(diagram.root, options);
    const padX = 24;
    const headerH = 26;
    const padBottom = 16;
    const startX = 16;
    const innerX = startX + padX;
    const width = innerX + inner.width + padX + 16;
    const height = headerH + inner.height + padBottom;
    const trunkY = headerH + inner.entryY;

    const params = diagram.parameters.length > 0 ? `{${diagram.parameters.join(', ')}}` : '';
    const mods = diagram.modifiers.join('');
    const title = `${mods}${diagram.name}${params}`;

    const parts = [
        svgText(16, 17, title, { class: 'rr-header' }),
        svgEl('circle', { cx: startX, cy: trunkY, r: 4, class: 'rr-start-dot' }),
        hLine(startX + 4, innerX, trunkY),
        translate(innerX, headerH, inner.svg),
        hLine(innerX + inner.width, width - 20, trunkY),
        svgEl('rect', {
            x: width - 20,
            y: trunkY - 5,
            width: 3,
            height: 10,
            class: 'rr-end-dot'
        }),
        svgEl('rect', {
            x: width - 15,
            y: trunkY - 5,
            width: 3,
            height: 10,
            class: 'rr-end-dot'
        })
    ];

    return { width, height, entryY: trunkY, exitY: trunkY, svg: parts.join('') };
}

export function renderRailroadSvg(
    diagram: ILarkRailroadDiagram,
    options: IRailroadRenderOptions = {}
): string {
    const box = layoutRailroadDiagram(diagram, options);
    return svgEl(
        'svg',
        {
            xmlns: 'http://www.w3.org/2000/svg',
            viewBox: `0 0 ${round(box.width)} ${round(box.height)}`,
            width: round(box.width),
            height: round(box.height),
            role: 'img',
            'aria-label': `Railroad diagram for ${diagram.name}`
        },
        `<style>${getRailroadSvgStyles()}</style>${box.svg}`
    );
}

export function exportRailroadStandaloneHtml(
    diagrams: readonly ILarkRailroadDiagram[],
    customCss = '',
    options: IRailroadRenderOptions = {}
): string {
    const sections = diagrams
        .map(
            (diagram) => `<section class="diagram-card">
<h2>${escapeXml(diagram.name)}</h2>
<div class="svg-wrap">${renderRailroadSvg(diagram, options)}</div>
</section>`
        )
        .join('\n');

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Lark Railroad Diagrams</title>
<style>
body { font-family: system-ui, -apple-system, sans-serif; margin: 24px; background: #ffffff; color: #0f172a; }
h1 { font-size: 20px; margin-bottom: 16px; }
.diagram-card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px; margin-bottom: 16px; background: #f8fafc; overflow-x: auto; }
.diagram-card h2 { font-size: 14px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; margin: 0 0 8px 0; }
.svg-wrap svg { max-width: 100%; height: auto; display: block; }
${customCss}
</style>
</head>
<body>
<h1>Lark Railroad Diagrams</h1>
${sections}
</body>
</html>
`;
}
