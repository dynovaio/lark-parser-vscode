import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import { describe, it } from 'node:test';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { ROOT_DIR } from '../../constants';

describe('CI/CD Coverage and JUnit Reporting Configuration', () => {
    it('merges Node test runner and Mocha XUnit XML suites into a unified junit.xml', () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-junit-merge-'));
        try {
            const unitXml = path.join(tmpDir, 'junit-unit.xml');
            const e2eXml = path.join(tmpDir, 'junit-e2e.xml');
            const mergedXml = path.join(tmpDir, 'junit.xml');

            fs.writeFileSync(
                unitXml,
                [
                    '<?xml version="1.0" encoding="utf-8"?>',
                    '<testsuites>',
                    '  <testsuite name="Unit Suite" tests="3" failures="0" errors="0">',
                    '    <testcase name="case 1" time="0.001" classname="test"/>',
                    '  </testsuite>',
                    '</testsuites>'
                ].join('\n'),
                'utf8'
            );

            fs.writeFileSync(
                e2eXml,
                [
                    '<testsuite name="Lark Extension E2E Test Suite" tests="3" failures="0" errors="0" skipped="0" time="4.2">',
                    '<testcase classname="Lark Extension E2E Test Suite" name="activates extension" time="1.1"/>',
                    '</testsuite>'
                ].join('\n'),
                'utf8'
            );

            const scriptUrl = pathToFileURL(
                path.join(ROOT_DIR, 'scripts', 'run-coverage.mjs')
            ).toString();

            const stdout = execFileSync(
                process.execPath,
                [
                    '--input-type=module',
                    '-e',
                    `import { mergeJunitReports } from ${JSON.stringify(scriptUrl)};` +
                        `const count = mergeJunitReports(${JSON.stringify([unitXml, e2eXml])}, ${JSON.stringify(mergedXml)});` +
                        'console.log(String(count));'
                ],
                { cwd: ROOT_DIR, encoding: 'utf8' }
            ).trim();

            assert.strictEqual(stdout, '2');
            const content = fs.readFileSync(mergedXml, 'utf8');
            assert.ok(content.startsWith('<?xml version="1.0" encoding="utf-8"?>\n<testsuites>'));
            assert.ok(content.includes('<testsuite name="Unit Suite"'));
            assert.ok(content.includes('<testsuite name="Lark Extension E2E Test Suite"'));
            assert.ok(content.trim().endsWith('</testsuites>'));
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    it('filters post-remap Istanbul coverage strictly to src/ TypeScript files excluding tests and .pnpm', () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-cov-filter-'));
        try {
            const sampleSrcFile = path.join(ROOT_DIR, 'src', 'semver.ts');
            const sampleTestFile = path.join(ROOT_DIR, 'src', 'test', 'extension.test.ts');
            const samplePnpmFile = path.join(
                ROOT_DIR,
                'node_modules',
                '.pnpm',
                'semver@7.8.6',
                'index.js'
            );

            const makeEntry = (filePath: string) => ({
                path: filePath,
                statementMap: {
                    '0': { start: { line: 1, column: 0 }, end: { line: 1, column: 10 } }
                },
                fnMap: {},
                branchMap: {},
                s: { '0': 1 },
                f: {},
                b: {}
            });

            const covJson = path.join(tmpDir, 'coverage-final.json');
            const outDir = path.join(tmpDir, 'out-cov');
            fs.writeFileSync(
                covJson,
                JSON.stringify({
                    [sampleSrcFile]: makeEntry(sampleSrcFile),
                    [sampleTestFile]: makeEntry(sampleTestFile),
                    [samplePnpmFile]: makeEntry(samplePnpmFile)
                }),
                'utf8'
            );

            const scriptUrl = pathToFileURL(
                path.join(ROOT_DIR, 'scripts', 'run-coverage.mjs')
            ).toString();

            const stdout = execFileSync(
                process.execPath,
                [
                    '--input-type=module',
                    '-e',
                    `import { mergeAndEmitIstanbulReports } from ${JSON.stringify(scriptUrl)};` +
                        `const count = mergeAndEmitIstanbulReports([${JSON.stringify(covJson)}], ${JSON.stringify(outDir)});` +
                        'console.log("TRACKED=" + count);'
                ],
                { cwd: ROOT_DIR, encoding: 'utf8' }
            );

            assert.ok(stdout.includes('TRACKED=1'));
            assert.ok(stdout.includes('All files'));
            const coberturaXml = fs.readFileSync(
                path.join(outDir, 'cobertura-coverage.xml'),
                'utf8'
            );
            assert.ok(coberturaXml.includes('semver.ts'));
            assert.strictEqual(coberturaXml.includes('extension.test.ts'), false);
            assert.strictEqual(coberturaXml.includes('.pnpm'), false);
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    it('aligns .vscode-test.mjs and .gitlab-ci.yml with root cobertura.xml and junit.xml reports', () => {
        const vscodeTestCfg = fs.readFileSync(path.join(ROOT_DIR, '.vscode-test.mjs'), 'utf8');
        assert.ok(vscodeTestCfg.includes("reporter: ['json']"));
        assert.strictEqual(vscodeTestCfg.includes("include: ['**/src/**']"), false);

        const gitlabCi = fs.readFileSync(path.join(ROOT_DIR, '.gitlab-ci.yml'), 'utf8');
        assert.ok(gitlabCi.includes('junit: junit.xml'));
        assert.ok(gitlabCi.includes('path: cobertura.xml'));
        assert.ok(gitlabCi.includes('report -r cobertura.xml'));
    });

    it('excludes pure-type types.ts files and verifies they emit zero runtime exports', () => {
        const findCompiledTypes = (dir: string): string[] => {
            const matches: string[] = [];
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    matches.push(...findCompiledTypes(full));
                } else if (entry.name === 'types.js') {
                    matches.push(full);
                }
            }
            return matches;
        };
        const typeFiles = findCompiledTypes(path.join(ROOT_DIR, 'out'));
        assert.ok(typeFiles.length >= 3, `Expected at least 3 compiled types.js files, found ${typeFiles.length}`);
        for (const compiledTypesPath of typeFiles) {
            const loaded = require(compiledTypesPath) as Record<string, unknown>;
            assert.deepStrictEqual(Object.keys(loaded), [], `${compiledTypesPath} must emit zero runtime exports`);
        }

        const scriptUrl = pathToFileURL(path.join(ROOT_DIR, 'scripts', 'run-coverage.mjs')).toString();
        const typeSrc = path.join(ROOT_DIR, 'src', 'visualization', 'types.ts');
        const result = execFileSync(
            process.execPath,
            [
                '--input-type=module',
                '-e',
                `import { isTrackedSourceFile } from ${JSON.stringify(scriptUrl)};` +
                    `console.log(String(isTrackedSourceFile(${JSON.stringify(typeSrc)})));`
            ],
            { cwd: ROOT_DIR, encoding: 'utf8' }
        ).trim();
        assert.strictEqual(result, 'false');
    });
});
