import * as assert from 'assert';
import * as fs from 'fs';
import { describe, it } from 'node:test';
import { PACKAGE_JSON, PACKAGE_JSON_PATH, PYTHON_VERSION, ROOT_DIR } from '../../constants';
import {
    isSemverCompatible,
    isSupportedPythonVersionTuple,
    parseSemverTuple
} from '../../semver';

describe('Constants and SemVer Utilities', () => {
    it('resolves extension root and Python 3.11 baseline from compiled out/ output', () => {
        assert.strictEqual(PYTHON_VERSION, '3.11');
        assert.ok(fs.existsSync(PACKAGE_JSON_PATH));
        assert.ok(fs.existsSync(ROOT_DIR));
        assert.strictEqual(PACKAGE_JSON.name, 'vscode-lark-parser');
        assert.strictEqual(PACKAGE_JSON.languageServerInfo.package.version, '0.5.1');
        assert.strictEqual(PACKAGE_JSON.languageServerInfo.formatterPackage.version, '0.2.1');
    });

    it('parses standard, pre-release, and PEP 440 dev version strings', () => {
        assert.deepStrictEqual(parseSemverTuple('0.5.1'), [0, 5, 1]);
        assert.deepStrictEqual(parseSemverTuple('0.5.1-rc.1'), [0, 5, 1]);
        assert.deepStrictEqual(parseSemverTuple('0.5.1.dev42'), [0, 5, 1]);
        assert.strictEqual(parseSemverTuple('invalid'), undefined);
        assert.strictEqual(parseSemverTuple('0.5'), undefined);
    });

    it('compares SemVer compatibility lexicographically within the same major version', () => {
        assert.strictEqual(isSemverCompatible('0.5.1', '0.5.1'), true);
        assert.strictEqual(isSemverCompatible('0.5.2', '0.5.1'), true);
        assert.strictEqual(isSemverCompatible('0.6.0', '0.5.1'), true);
        assert.strictEqual(isSemverCompatible('0.5.0', '0.5.1'), false);
        assert.strictEqual(isSemverCompatible('0.4.9', '0.5.1'), false);
        assert.strictEqual(isSemverCompatible('1.0.0', '0.5.1'), false);
    });

    it('enforces Python 3.11+ minimum interpreter version', () => {
        assert.strictEqual(isSupportedPythonVersionTuple(3, 9), false);
        assert.strictEqual(isSupportedPythonVersionTuple(3, 10), false);
        assert.strictEqual(isSupportedPythonVersionTuple(3, 11), true);
        assert.strictEqual(isSupportedPythonVersionTuple(3, 14), true);
        assert.strictEqual(isSupportedPythonVersionTuple(4, 0), true);
    });
});
