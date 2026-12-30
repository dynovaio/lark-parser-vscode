import * as assert from 'assert';
import * as fs from 'fs';
import { describe, it } from 'node:test';
import * as path from 'path';
import { ROOT_DIR } from '../../constants';
import {
    buildSentenceTestCase,
    clampSentenceOptions,
    extractNonTemplateRuleNames
} from '../../visualization/sentenceHelpers';

describe('Sample Sentence Generator Helpers', () => {
    it('clamps sentence generation parameters to safe ranges and handles invalid numbers', () => {
        const clamped = clampSentenceOptions({
            startRule: '  expr  ',
            count: 999,
            maxDepth: 0,
            maxRepeat: 50,
            convergenceFactor: 1.5,
            seed: 42.9,
            asciiOnly: false
        });
        assert.deepStrictEqual(clamped, {
            startRule: 'expr',
            count: 100,
            maxDepth: 1,
            maxRepeat: 10,
            convergenceFactor: 1.0,
            seed: 42,
            asciiOnly: false
        });

        const defaults = clampSentenceOptions({
            startRule: '   ',
            count: Number.NaN,
            maxDepth: Number.POSITIVE_INFINITY,
            maxRepeat: -5,
            convergenceFactor: 0.01,
            seed: Number.NaN
        });
        assert.deepStrictEqual(defaults, {
            startRule: undefined,
            count: 10,
            maxDepth: 15,
            maxRepeat: 1,
            convergenceFactor: 0.1,
            seed: undefined,
            asciiOnly: true
        });

        assert.strictEqual(clampSentenceOptions({ maxDepth: 55 }).maxDepth, 55);
        assert.strictEqual(clampSentenceOptions({ maxDepth: 99 }).maxDepth, 60);
    });

    it('extracts unique non-template rule names from document symbols', () => {
        const rules = extractNonTemplateRuleNames([
            { name: 'start', kind: 5 },
            { name: ' NUMBER ', kind: 14 },
            { name: 'common', kind: 1 },
            { name: 'sep', kind: 5, children: [{ name: 'x', kind: 7 }] },
            { name: 'pair{a}', kind: 5 },
            { name: '  ', kind: 5 },
            { name: 'expr', kind: 5 },
            { name: 'start', kind: 5 },
            { name: 'term', kind: 5 }
        ]);
        assert.deepStrictEqual(rules, ['start', 'expr', 'term']);
        assert.deepStrictEqual(extractNonTemplateRuleNames(undefined), []);
    });

    it('builds saved test case payloads from generated sentences', () => {
        const emptyCase = buildSentenceTestCase(
            { text: '', tokenCount: 0, charLength: 0, depth: 0, valid: true, error: null },
            'start',
            0
        );
        assert.strictEqual(emptyCase.id, 'sample-start-1');
        assert.strictEqual(emptyCase.name, 'Sample #1: (empty)');
        assert.strictEqual(emptyCase.expectedOk, true);

        const longCase = buildSentenceTestCase(
            {
                text: '1 + 2 + 3 + 4 + 5 + 6 + 7 + 8 + 9',
                tokenCount: 17,
                charLength: 33,
                depth: 4,
                valid: false,
                error: 'Unexpected token'
            },
            'expr-rule',
            2
        );
        assert.strictEqual(longCase.id, 'sample-expr_rule-3');
        assert.ok(longCase.name.startsWith('Sample #3: '));
        assert.ok(longCase.name.endsWith('…'));
        assert.strictEqual(longCase.expectedOk, false);
    });

    it('enforces safe DOM rendering without innerHTML or browser popups in sentences.ts', () => {
        const src = fs.readFileSync(path.join(ROOT_DIR, 'webview-ui', 'sentences.ts'), 'utf8');
        for (const forbidden of [
            'innerHTML',
            'outerHTML',
            'insertAdjacentHTML',
            'document.write',
            'eval(',
            'new Function',
            'alert(',
            'confirm(',
            'prompt('
        ]) {
            assert.strictEqual(
                src.includes(forbidden),
                false,
                `Found forbidden pattern "${forbidden}" in webview-ui/sentences.ts`
            );
        }
    });
});
