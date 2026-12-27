import * as assert from 'assert';
import * as fs from 'fs';
import { describe, it } from 'node:test';
import * as os from 'os';
import * as path from 'path';
import {
    deriveDefaultClassName,
    deriveStandaloneFileName,
    formatPytestParametrize,
    resolveStandaloneSaveTarget,
    validatePythonClassName
} from '../../codegen/codegenHelpers';

describe('Python Codegen Helpers', () => {
    it('derives default class names from grammar filenames and stub styles', () => {
        assert.strictEqual(deriveDefaultClassName('/ws/calc.lark', 'transformer'), 'CalcTransformer');
        assert.strictEqual(deriveDefaultClassName('/ws/my-json_expr.lark', 'v_args_inline'), 'MyJsonExprTransformer');
        assert.strictEqual(deriveDefaultClassName('/ws/calc.lark', 'ast_utils'), 'CalcVisitor');
        assert.strictEqual(deriveDefaultClassName('/ws/123.lark', 'transformer'), 'Grammar123Transformer');
    });

    it('validates Python class names and rejects invalid identifiers or keywords', () => {
        assert.strictEqual(validatePythonClassName(''), undefined);
        assert.strictEqual(validatePythonClassName('   '), undefined);
        assert.strictEqual(validatePythonClassName('CalcTransformer'), undefined);
        assert.strictEqual(validatePythonClassName('_Custom_2'), undefined);
        assert.ok(validatePythonClassName('2BadName')?.includes('valid Python identifier'));
        assert.ok(validatePythonClassName('bad-name')?.includes('valid Python identifier'));
        assert.ok(validatePythonClassName('class')?.includes('reserved Python keyword'));
        assert.ok(validatePythonClassName('None')?.includes('reserved Python keyword'));
    });

    it('derives standalone parser filenames for python and json formats', () => {
        assert.strictEqual(deriveStandaloneFileName('/ws/calc.lark', 'python'), 'calc_standalone.py');
        assert.strictEqual(deriveStandaloneFileName('/ws/calc.lark', 'json'), 'calc_lalr.json');
    });

    it('resolves safe workspace standalone output targets and blocks traversal', () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-codegen-'));
        const siblingRoot = `${tmpRoot}-evil`;
        const subDir = path.join(tmpRoot, 'generated');
        fs.mkdirSync(subDir, { recursive: true });
        const grammarPath = path.join(tmpRoot, 'calc.lark');

        try {
            // Default beside grammar
            assert.strictEqual(
                resolveStandaloneSaveTarget(tmpRoot, grammarPath, '', 'python'),
                path.join(tmpRoot, 'calc_standalone.py')
            );
            // Relative file path
            assert.strictEqual(
                resolveStandaloneSaveTarget(tmpRoot, grammarPath, 'generated/parser.py', 'python'),
                path.join(subDir, 'parser.py')
            );
            // Existing directory appends default filename
            assert.strictEqual(
                resolveStandaloneSaveTarget(tmpRoot, grammarPath, 'generated', 'json'),
                path.join(subDir, 'calc_lalr.json')
            );
            // Trailing slash appends default filename
            assert.strictEqual(
                resolveStandaloneSaveTarget(tmpRoot, grammarPath, 'out/', 'python'),
                path.join(tmpRoot, 'out', 'calc_standalone.py')
            );
            // Path traversal blocked
            assert.strictEqual(
                resolveStandaloneSaveTarget(tmpRoot, grammarPath, '../outside.py', 'python'),
                undefined
            );
            // Absolute path blocked
            assert.strictEqual(
                resolveStandaloneSaveTarget(tmpRoot, grammarPath, '/etc/passwd.py', 'python'),
                undefined
            );
            // Sibling prefix bypass blocked
            assert.strictEqual(
                resolveStandaloneSaveTarget(
                    tmpRoot,
                    grammarPath,
                    path.join('..', path.basename(siblingRoot), 'out.py'),
                    'python'
                ),
                undefined
            );
            // Wrong extension blocked
            assert.strictEqual(
                resolveStandaloneSaveTarget(tmpRoot, grammarPath, 'generated/parser.txt', 'python'),
                undefined
            );
            assert.strictEqual(
                resolveStandaloneSaveTarget(tmpRoot, grammarPath, 'generated/table.py', 'json'),
                undefined
            );
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    it('formats pytest parametrize snippets with escaped quotes, newlines, and empty strings', () => {
        const output = formatPytestParametrize('my-rule', [
            { text: '', tokenCount: 0, charLength: 0, depth: 0, valid: true, error: null },
            { text: 'a "b"\nc', tokenCount: 2, charLength: 7, depth: 1, valid: true, error: null }
        ]);
        assert.ok(output.includes('@pytest.mark.parametrize("sample", ['));
        assert.ok(output.includes('    "",'));
        assert.ok(output.includes('    "a \\"b\\"\\nc",'));
        assert.ok(output.includes('def test_my_rule_samples(parser, sample: str) -> None:'));
    });
});
