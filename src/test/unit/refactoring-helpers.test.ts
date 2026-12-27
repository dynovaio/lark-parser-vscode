import * as assert from 'assert';
import { describe, it } from 'node:test';
import {
    isStringOrRegexLiteral,
    suggestExtractedName,
    validateRuleName,
    validateTerminalName
} from '../../refactoring-helpers';

describe('Refactoring Helpers', () => {
    it('validates rule names according to Lark lexical rules', () => {
        assert.strictEqual(validateRuleName('expr'), undefined);
        assert.strictEqual(validateRuleName('_helper_1'), undefined);
        assert.strictEqual(validateRuleName('bin_tail'), undefined);
        assert.ok(typeof validateRuleName('') === 'string');
        assert.ok(typeof validateRuleName('   ') === 'string');
        assert.ok(typeof validateRuleName('UPPER') === 'string');
        assert.ok(typeof validateRuleName('123bad') === 'string');
        assert.ok(typeof validateRuleName('my-rule') === 'string');
    });

    it('validates terminal names according to Lark lexical rules', () => {
        assert.strictEqual(validateTerminalName('NUMBER'), undefined);
        assert.strictEqual(validateTerminalName('_WS_2'), undefined);
        assert.strictEqual(validateTerminalName('KW_RETURN'), undefined);
        assert.ok(typeof validateTerminalName('') === 'string');
        assert.ok(typeof validateTerminalName('lower') === 'string');
        assert.ok(typeof validateTerminalName('MixedCase') === 'string');
        assert.ok(typeof validateTerminalName('9TERM') === 'string');
    });

    it('detects string and regex literals', () => {
        assert.strictEqual(isStringOrRegexLiteral('"return"'), true);
        assert.strictEqual(isStringOrRegexLiteral('"select"i'), true);
        assert.strictEqual(isStringOrRegexLiteral('/[0-9]+/'), true);
        assert.strictEqual(isStringOrRegexLiteral('expr "+" term'), false);
        assert.strictEqual(isStringOrRegexLiteral('   '), false);
    });

    it('suggests sensible extracted names for rules and terminals', () => {
        assert.strictEqual(suggestExtractedName('"return"', 'terminal'), 'KW_RETURN');
        assert.strictEqual(suggestExtractedName('"return"', 'rule'), 'return_kw');
        assert.strictEqual(suggestExtractedName('"123"', 'rule'), 'rule_123');
        assert.strictEqual(suggestExtractedName('/[0-9]+/', 'terminal'), 'EXTRACTED_TERM');
        assert.strictEqual(suggestExtractedName('/[0-9]+/', 'rule'), 'extracted_rule');
        assert.strictEqual(suggestExtractedName('term "+" term', 'rule'), 'extracted_rule');
    });
});
