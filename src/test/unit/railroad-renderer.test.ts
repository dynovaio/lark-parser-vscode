import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    exportRailroadStandaloneHtml,
    layoutNode,
    renderRailroadSvg
} from '../../visualization/railroadRenderer';
import type { ILarkRailroadDiagram, RailroadNode } from '../../visualization/types';

function makeDiagram(name: string, root: RailroadNode): ILarkRailroadDiagram {
    return {
        name,
        kind: 'rule',
        modifiers: [],
        parameters: [],
        priority: 0,
        directive: null,
        sourceUri: 'file:///workspace/sample.lark',
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 10 } },
        selectionRange: { start: { line: 0, character: 0 }, end: { line: 0, character: name.length } },
        referencedSymbols: [],
        root
    };
}

describe('railroadRenderer', () => {
    it('escapes XML special characters in malicious literals and labels', () => {
        const diagram = makeDiagram('xss_rule', {
            type: 'literal',
            value: '"><script>alert(1)</script>',
            caseInsensitive: true
        });
        const svg = renderRailroadSvg(diagram);
        assert.equal(svg.includes('<script>'), false);
        assert.equal(svg.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
        assert.equal(svg.includes('role="img"'), true);
        assert.equal(svg.includes('aria-label="Railroad diagram for xss_rule"'), true);
    });

    it('renders all EBNF constructs deterministically', () => {
        const root: RailroadNode = {
            type: 'sequence',
            items: [
                { type: 'empty' },
                { type: 'regex', pattern: '[a-z]+', flags: 'i' },
                { type: 'char_range', start: '0', end: '9' },
                {
                    type: 'terminal',
                    name: 'NUMBER',
                    isStdlib: true,
                    targetUri: 'file:///stdlib/common.lark',
                    targetRange: { start: { line: 1, character: 0 }, end: { line: 1, character: 6 } }
                },
                {
                    type: 'nonterminal',
                    name: 'expr',
                    targetUri: 'file:///workspace/sample.lark',
                    targetRange: { start: { line: 2, character: 0 }, end: { line: 2, character: 4 } }
                },
                {
                    type: 'choice',
                    branches: [
                        { type: 'literal', value: 'a', caseInsensitive: false },
                        { type: 'literal', value: 'b', caseInsensitive: false }
                    ]
                },
                { type: 'optional', item: { type: 'literal', value: 'opt', caseInsensitive: false } },
                {
                    type: 'one_or_more',
                    item: { type: 'literal', value: 'item', caseInsensitive: false },
                    separator: { type: 'literal', value: ',', caseInsensitive: false }
                },
                {
                    type: 'zero_or_more',
                    item: { type: 'literal', value: 'z', caseInsensitive: false },
                    separator: null
                },
                {
                    type: 'repeat',
                    item: { type: 'literal', value: 'r', caseInsensitive: false },
                    min: 2,
                    max: 4
                },
                {
                    type: 'repeat',
                    item: { type: 'literal', value: 'u', caseInsensitive: false },
                    min: 3,
                    max: null
                },
                {
                    type: 'alias',
                    name: 'my_alias',
                    item: { type: 'literal', value: 'k', caseInsensitive: false }
                }
            ]
        };

        const svg = renderRailroadSvg(makeDiagram('all_constructs', root));
        assert.match(svg, /^<svg /);
        assert.equal(svg.includes('rr-stdlib'), true);
        assert.equal(svg.includes('data-symbol="expr"'), true);
        assert.equal(svg.includes('→ my_alias'), true);
        assert.equal(svg.includes('× 2..4'), true);
        assert.equal(svg.includes('× 3..∞'), true);
        assert.equal(svg.includes('ε'), true);
    });

    it('supports expanded and compact template calls', () => {
        const tplNode: RailroadNode = {
            type: 'template_call',
            template: 'sep',
            arguments: [
                { type: 'nonterminal', name: 'value', targetUri: null, targetRange: null },
                { type: 'literal', value: ',', caseInsensitive: false }
            ],
            expanded: {
                type: 'one_or_more',
                item: { type: 'nonterminal', name: 'value', targetUri: null, targetRange: null },
                separator: { type: 'literal', value: ',', caseInsensitive: false }
            }
        };

        const expandedBox = layoutNode(tplNode, { expandTemplates: true });
        const compactBox = layoutNode(tplNode, { expandTemplates: false });
        assert.equal(expandedBox.svg.includes('rr-template-frame'), true);
        assert.equal(compactBox.svg.includes('rr-template-compact'), true);
    });

    it('handles degenerate empty sequence and single-branch choice', () => {
        const emptySeq = layoutNode({ type: 'sequence', items: [] });
        assert.equal(emptySeq.svg.includes('ε'), true);
        const singleChoice = layoutNode({
            type: 'choice',
            branches: [{ type: 'literal', value: 'only', caseInsensitive: false }]
        });
        assert.equal(singleChoice.svg.includes('only'), true);
        const emptyChoice = layoutNode({ type: 'choice', branches: [] });
        assert.equal(emptyChoice.svg.includes('ε'), true);
    });

    it('exports standalone HTML document containing escaped diagram names', () => {
        const html = exportRailroadStandaloneHtml(
            [makeDiagram('a<b>c', { type: 'literal', value: 'x', caseInsensitive: false })],
            '.diagram-card { padding: 20px; }'
        );
        assert.match(html, /^<!DOCTYPE html>/);
        assert.equal(html.includes('a&lt;b&gt;c'), true);
        assert.equal(html.includes('.diagram-card { padding: 20px; }'), true);
    });
});
