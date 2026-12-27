import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    clampOffsetSpan,
    computeErrorSpan,
    treeHasAmbiguity
} from '../../visualization/playgroundHelpers';

describe('playgroundHelpers', () => {
    it('detects _ambig nodes anywhere in a parse tree', () => {
        assert.equal(treeHasAmbiguity(null), false);
        assert.equal(treeHasAmbiguity({ id: 'n0', kind: 'rule', label: 'start', children: [] }), false);
        assert.equal(
            treeHasAmbiguity({
                id: 'n0',
                kind: 'rule',
                label: 'start',
                children: [
                    { id: 'n1', kind: 'token', label: 'NUM', value: '1' },
                    { id: 'n2', kind: 'ambig', label: '_ambig', ambiguityCount: 2, children: [] }
                ]
            }),
            true
        );
    });

    it('clamps offset spans cleanly within text bounds', () => {
        assert.equal(clampOffsetSpan(undefined, 5, 10), undefined);
        assert.equal(clampOffsetSpan(Number.NaN, 5, 10), undefined);
        assert.deepEqual(clampOffsetSpan(-3, 50, 10), { startOffset: 0, endOffset: 10 });
        assert.deepEqual(clampOffsetSpan(4, 2, 10), { startOffset: 4, endOffset: 4 });
        assert.deepEqual(clampOffsetSpan(2, undefined, 10), { startOffset: 2, endOffset: 2 });
    });

    it('computes safe error spans including zero-length and EOF cases', () => {
        assert.deepEqual(computeErrorSpan({ line: 2, character: 4, length: 3 }), {
            startLine: 2,
            startChar: 4,
            endLine: 2,
            endChar: 7
        });
        assert.deepEqual(computeErrorSpan({ line: -1, character: -2, length: 0 }), {
            startLine: 0,
            startChar: 0,
            endLine: 0,
            endChar: 1
        });
    });
});
