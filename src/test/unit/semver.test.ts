import * as assert from 'assert';
import * as fs from 'fs';
import { describe, it } from 'node:test';
import * as path from 'path';
import { PACKAGE_JSON, PACKAGE_JSON_PATH, PYTHON_VERSION, ROOT_DIR } from '../../constants';
import {
    compareParsedVersions,
    isSemverCompatible,
    isSupportedPythonVersionTuple,
    parseSemverTuple,
    parseVersionInfo
} from '../../semver';

describe('Constants and SemVer / PEP 440 Utilities', () => {
    it('resolves extension root, Python 3.11 baseline, and bundled 0.9.0 / 0.4.1 versions', () => {
        assert.strictEqual(PYTHON_VERSION, '3.11');
        assert.ok(fs.existsSync(PACKAGE_JSON_PATH));
        assert.ok(fs.existsSync(ROOT_DIR));
        assert.strictEqual(PACKAGE_JSON.name, 'vscode-lark-parser');
        assert.strictEqual(PACKAGE_JSON.languageServerInfo.package.version, '0.9.0');
        assert.strictEqual(PACKAGE_JSON.languageServerInfo.formatterPackage.version, '0.4.1');
    });

    it('parses standard, SemVer pre-release, and PEP 440 .devN version strings', () => {
        assert.deepStrictEqual(parseSemverTuple('0.6.0'), [0, 6, 0]);
        assert.deepStrictEqual(parseSemverTuple('0.6.0-rc.1'), [0, 6, 0]);
        assert.deepStrictEqual(parseSemverTuple('0.6.0.dev42'), [0, 6, 0]);
        assert.deepStrictEqual(parseSemverTuple('0.6.0+git123'), [0, 6, 0]);
        assert.strictEqual(parseSemverTuple('invalid'), undefined);
        assert.strictEqual(parseSemverTuple('0.6'), undefined);

        const devInfo = parseVersionInfo('0.6.0.dev41');
        const rcInfo = parseVersionInfo('0.6.0-rc.1');
        const stableInfo = parseVersionInfo('0.6.0');
        assert.ok(devInfo && rcInfo && stableInfo);
        assert.ok(compareParsedVersions(devInfo, rcInfo) < 0);
        assert.ok(compareParsedVersions(rcInfo, stableInfo) < 0);
    });

    it('enforces strict PEP 440 / pre-release precedence within the same major version', () => {
        assert.strictEqual(isSemverCompatible('0.6.0', '0.6.0'), true);
        assert.strictEqual(isSemverCompatible('0.6.1', '0.6.0'), true);
        assert.strictEqual(isSemverCompatible('0.7.0', '0.6.0'), true);
        assert.strictEqual(isSemverCompatible('0.5.9', '0.6.0'), false);
        assert.strictEqual(isSemverCompatible('1.0.0', '0.6.0'), false);

        // Pre-release & PEP 440 .devN ordering: 0.6.0.dev41 < 0.6.0.dev42 < 0.6.0-rc.1 < 0.6.0
        assert.strictEqual(isSemverCompatible('0.6.0.dev41', '0.6.0.dev42'), false);
        assert.strictEqual(isSemverCompatible('0.6.0.dev42', '0.6.0.dev41'), true);
        assert.strictEqual(isSemverCompatible('0.6.0.dev42', '0.6.0'), false);
        assert.strictEqual(isSemverCompatible('0.6.0-dev.42', '0.6.0'), false);
        assert.strictEqual(isSemverCompatible('0.6.0-rc.1', '0.6.0'), false);
        assert.strictEqual(isSemverCompatible('0.6.0-alpha.2', '0.6.0-beta.1'), false);
        assert.strictEqual(isSemverCompatible('0.6.0-preview.1', '0.6.0-beta.1'), true);
        assert.strictEqual(isSemverCompatible('0.6.0', '0.6.0.dev42'), true);
        assert.strictEqual(isSemverCompatible('invalid', '0.6.0'), false);
    });

    it('enforces Python 3.11+ minimum interpreter version', () => {
        assert.strictEqual(isSupportedPythonVersionTuple(3, 9), false);
        assert.strictEqual(isSupportedPythonVersionTuple(3, 10), false);
        assert.strictEqual(isSupportedPythonVersionTuple(3, 11), true);
        assert.strictEqual(isSupportedPythonVersionTuple(3, 14), true);
        assert.strictEqual(isSupportedPythonVersionTuple(4, 0), true);
    });

    it('anchors Commitizen version_files strictly to the root package.json version line', () => {
        const czToml = fs.readFileSync(path.join(ROOT_DIR, '.cz.toml'), 'utf8');
        const patternMatch = czToml.match(/'package\.json:([^']+)'/);
        assert.ok(patternMatch, 'Expected package.json entry in .cz.toml version_files');
        const matcher = new RegExp(patternMatch[1]);
        const pkgLines = fs.readFileSync(PACKAGE_JSON_PATH, 'utf8').split(/\r?\n/);
        const matchingLines = pkgLines.filter((line) => matcher.test(line));
        assert.strictEqual(matchingLines.length, 1);
        assert.strictEqual(
            matchingLines[0].trim(),
            `"version": "${PACKAGE_JSON.version}",`
        );
    });
});
