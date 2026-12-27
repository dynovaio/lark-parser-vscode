import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    exportGraphDot,
    fromDependencyGraph,
    fromLalrGraph,
    renderGraphSvg
} from '../../visualization/graphRenderer';
import type {
    ILarkDependencyGraphResponse,
    ILarkLalrGraphResponse
} from '../../visualization/types';

describe('graphRenderer', () => {
    it('renders empty graph message cleanly', () => {
        const svg = renderGraphSvg([], []);
        assert.equal(svg.includes('No nodes to display.'), true);
    });

    it('renders dependency graphs with cycles, unreachable nodes, self-loops, and overrides', () => {
        const model: ILarkDependencyGraphResponse = {
            uri: 'file:///workspace/g.lark',
            nodes: [
                {
                    id: 'start',
                    label: 'start',
                    kind: 'rule',
                    uri: 'file:///workspace/g.lark',
                    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
                    selectionRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
                    modulePath: null,
                    isStdlib: false,
                    isStart: true,
                    isReachable: true,
                    inCycle: false,
                    sccId: null
                },
                {
                    id: 'expr',
                    label: 'expr',
                    kind: 'rule',
                    uri: 'file:///workspace/g.lark',
                    range: null,
                    selectionRange: null,
                    modulePath: null,
                    isStdlib: false,
                    isStart: false,
                    isReachable: true,
                    inCycle: true,
                    sccId: 0
                },
                {
                    id: 'orphan',
                    label: 'orphan',
                    kind: 'terminal',
                    uri: null,
                    range: null,
                    selectionRange: null,
                    modulePath: null,
                    isStdlib: true,
                    isStart: false,
                    isReachable: false,
                    inCycle: false,
                    sccId: null
                }
            ],
            edges: [
                { source: 'start', target: 'expr', kind: 'reference' },
                { source: 'expr', target: 'expr', kind: 'reference' }
            ],
            cycles: [['expr']]
        };

        const { nodes, edges } = fromDependencyGraph(model);
        const svg = renderGraphSvg(nodes, edges, {
            positionOverrides: { expr: { x: 240, y: 180 } },
            selectedNodeId: 'start',
            highlightedNodeIds: new Set(['expr'])
        });
        assert.equal(svg.includes('gr-cycle'), true);
        assert.equal(svg.includes('gr-unreachable'), true);
        assert.equal(svg.includes('transform="translate(240,180)"'), true);
        assert.equal(svg.includes('gr-selected'), true);
        assert.equal(svg.includes('gr-highlight'), true);

        const dot = exportGraphDot(nodes, edges, 'Dep-Test');
        assert.equal(dot.includes('digraph Dep_Test'), true);
        assert.equal(dot.includes('color="#dc2626"'), true);
        assert.equal(dot.includes('style=dashed'), true);
    });

    it('renders LALR state graphs highlighting conflict states and DOT export', () => {
        const model: ILarkLalrGraphResponse = {
            uri: 'file:///workspace/g.lark',
            ok: true,
            error: null,
            totalStates: 2,
            truncated: false,
            states: [
                {
                    id: 0,
                    isStart: true,
                    hasConflict: false,
                    kernelItems: ['start -> • expr'],
                    closureItems: ['start -> • expr'],
                    reductions: []
                },
                {
                    id: 1,
                    isStart: false,
                    hasConflict: true,
                    kernelItems: ['expr -> expr • "+" expr'],
                    closureItems: ['expr -> expr • "+" expr'],
                    reductions: [{ lookahead: 'PLUS', rule: 'expr' }]
                }
            ],
            transitions: [
                { from: 0, to: 1, source: 0, target: 1, symbol: 'expr', isTerminal: false }
            ],
            conflicts: [
                { stateId: 1, kind: 'shift_reduce', lookahead: 'PLUS', reduceRule: 'expr', shiftRules: ['expr'] }
            ]
        };

        const { nodes, edges } = fromLalrGraph(model);
        const svg = renderGraphSvg(nodes, edges);
        assert.equal(svg.includes('gr-conflict'), true);
        assert.equal(svg.includes('⚠ State 1'), true);
        const dot = exportGraphDot(nodes, edges, 'LalrGraph');
        assert.equal(dot.includes('color="#ea580c"'), true);
        assert.equal(dot.includes('[label="expr"]'), true);
    });

    it('escapes aria-label exactly once without double XML encoding', () => {
        const svg = renderGraphSvg(
            [{ id: 'x', label: '<"expr">', kind: 'rule' }],
            [],
            { title: 'Title <1>' }
        );
        assert.equal(svg.includes('aria-label="&lt;&quot;expr&quot;&gt;"'), true);
        assert.equal(svg.includes('&amp;lt;'), false);
        assert.equal(svg.includes('&amp;quot;'), false);
    });
});
