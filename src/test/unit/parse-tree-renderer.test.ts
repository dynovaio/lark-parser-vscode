import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    escapeParseTreeLabel,
    exportParseTreeDot,
    exportParseTreeJson,
    renderParseTreeSvg
} from '../../visualization/parseTreeRenderer';
import type { ILarkParseTreeNode } from '../../visualization/types';

function sampleTree(): ILarkParseTreeNode {
    return {
        id: 'n0',
        kind: 'rule',
        label: 'start',
        startOffset: 0,
        endOffset: 5,
        children: [
            {
                id: 'n1',
                kind: 'ambig',
                label: '_ambig',
                ambiguityCount: 2,
                children: [
                    {
                        id: 'n2',
                        kind: 'rule',
                        label: 'branch_a',
                        isAlias: true,
                        children: [
                            { id: 'n3', kind: 'token', label: 'WORD', value: 'hello', startOffset: 0, endOffset: 5 }
                        ]
                    },
                    {
                        id: 'n4',
                        kind: 'rule',
                        label: 'branch_b',
                        children: [
                            { id: 'n5', kind: 'none', label: '∅' }
                        ]
                    }
                ]
            }
        ]
    };
}

describe('parseTreeRenderer', () => {
    it('renders compact and cluster layouts in both orientations', () => {
        const tree = sampleTree();
        const compactV = renderParseTreeSvg(tree, { layoutMode: 'compact', orientation: 'vertical' });
        const clusterH = renderParseTreeSvg(tree, { layoutMode: 'cluster', orientation: 'horizontal' });
        assert.match(compactV, /^<svg /);
        assert.match(clusterH, /^<svg /);
        assert.equal(compactV.includes('pt-ambig'), true);
        assert.equal(compactV.includes('⇄ 1/2'), true);
    });

    it('switches active _ambig branch and supports compare-all mode', () => {
        const tree = sampleTree();
        const secondBranch = renderParseTreeSvg(tree, { selectedAmbigBranches: { n1: 1 } });
        assert.equal(secondBranch.includes('branch_b'), true);
        assert.equal(secondBranch.includes('branch_a'), false);
        assert.equal(secondBranch.includes('⇄ 2/2'), true);

        const allBranches = renderParseTreeSvg(tree, { showAllAmbigBranches: true });
        assert.equal(allBranches.includes('branch_a'), true);
        assert.equal(allBranches.includes('branch_b'), true);
    });

    it('hides children of collapsed nodes and shows count hint', () => {
        const tree = sampleTree();
        const collapsed = renderParseTreeSvg(tree, { collapsedIds: new Set(['n0']) });
        assert.equal(collapsed.includes('branch_a'), false);
        assert.equal(collapsed.includes('+1'), true);
    });

    it('exports valid JSON and Graphviz DOT', () => {
        const tree = sampleTree();
        const json = exportParseTreeJson(tree);
        const parsed = JSON.parse(json) as ILarkParseTreeNode;
        assert.equal(parsed.id, 'n0');

        const dot = exportParseTreeDot(tree, { orientation: 'horizontal', showAllAmbigBranches: true });
        assert.equal(dot.includes('digraph LarkParseTree'), true);
        assert.equal(dot.includes('rankdir=LR;'), true);
        assert.equal(dot.includes('shape=diamond'), true);
        assert.equal(escapeParseTreeLabel('<a>'), '&lt;a&gt;');
    });
});
