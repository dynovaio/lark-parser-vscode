#!/usr/bin/env node
/**
 * Runs Layer 1 headless unit tests (with V8 coverage) and Layer 2 VS Code
 * Extension Host E2E tests (with V8 sourcemap coverage), merges and filters
 * post-remap Istanbul coverage strictly to `src/` (excluding tests and bundled
 * node_modules/.pnpm dependencies), and emits root-level `cobertura.xml` and
 * `junit.xml` reports aligned with GitLab CI and Codacy.
 */

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');
const SRC_TEST_DIR = path.join(SRC_DIR, 'test');
const COVERAGE_DIR = path.join(ROOT_DIR, 'coverage');
const ROOT_COBERTURA = path.join(ROOT_DIR, 'cobertura.xml');
const ROOT_JUNIT = path.join(ROOT_DIR, 'junit.xml');

function loadIstanbulToolchain() {
    const vscPkg = fs.realpathSync(
        path.join(ROOT_DIR, 'node_modules', '@vscode', 'test-cli', 'package.json')
    );
    const reqVsc = createRequire(vscPkg);
    const c8Entry = reqVsc.resolve('c8');
    const reqC8 = createRequire(c8Entry);

    return {
        Report: reqVsc('c8').Report,
        libCoverage: reqC8('istanbul-lib-coverage'),
        libReport: reqC8('istanbul-lib-report'),
        reports: reqC8('istanbul-reports')
    };
}

export function isTrackedSourceFile(filePath, rootDir = ROOT_DIR) {
    const normalizedRootSrc = path.resolve(rootDir, 'src') + path.sep;
    const normalizedRootTest = path.resolve(rootDir, 'src', 'test') + path.sep;
    const resolved = path.resolve(filePath);

    if (!resolved.startsWith(normalizedRootSrc)) {
        return false;
    }
    if (resolved.startsWith(normalizedRootTest)) {
        return false;
    }
    if (resolved.endsWith('.d.ts') || path.basename(resolved) === 'types.ts' || !resolved.endsWith('.ts')) {
        return false;
    }
    return true;
}

export function mergeAndEmitIstanbulReports(coverageJsonPaths, outputDir, rootDir = ROOT_DIR) {
    const { libCoverage, libReport, reports } = loadIstanbulToolchain();
    const mergedMap = libCoverage.createCoverageMap({});

    for (const jsonPath of coverageJsonPaths) {
        if (!fs.existsSync(jsonPath)) {
            throw new Error(`Expected Istanbul JSON coverage file not found: ${jsonPath}`);
        }
        const rawMap = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        for (const [fileKey, fileCov] of Object.entries(rawMap)) {
            const candidatePath = fileCov?.path ?? fileKey;
            if (isTrackedSourceFile(candidatePath, rootDir)) {
                mergedMap.addFileCoverage(fileCov);
            }
        }
    }

    fs.mkdirSync(outputDir, { recursive: true });
    const context = libReport.createContext({
        dir: outputDir,
        coverageMap: mergedMap
    });

    for (const reporterName of ['text', 'lcov', 'cobertura']) {
        reports
            .create(reporterName, {
                skipEmpty: false,
                skipFull: false,
                maxCols: process.stdout.columns || 100
            })
            .execute(context);
    }

    return mergedMap.files().length;
}

export function extractTestSuitesXml(rawXml) {
    const matches = rawXml.match(/<testsuite\b[\s\S]*?<\/testsuite>/g);
    return matches ?? [];
}

export function mergeJunitReports(inputPaths, outputPath) {
    const suites = [];
    for (const filePath of inputPaths) {
        if (!fs.existsSync(filePath)) {
            throw new Error(`Expected JUnit report file was not generated: ${filePath}`);
        }
        const rawXml = fs.readFileSync(filePath, 'utf8');
        suites.push(...extractTestSuitesXml(rawXml));
    }

    if (suites.length === 0) {
        throw new Error('No <testsuite> entries were found across generated JUnit reports.');
    }

    const merged = [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<testsuites>',
        ...suites,
        '</testsuites>',
        ''
    ].join('\n');

    fs.writeFileSync(outputPath, merged, 'utf8');
    return suites.length;
}

async function main() {
    fs.rmSync(COVERAGE_DIR, { recursive: true, force: true });
    fs.mkdirSync(COVERAGE_DIR, { recursive: true });
    for (const target of [ROOT_COBERTURA, ROOT_JUNIT]) {
        if (fs.existsSync(target)) {
            fs.rmSync(target, { force: true });
        }
    }

    const unitJunitPath = path.join(COVERAGE_DIR, 'junit-unit.xml');
    const e2eJunitPath = path.join(COVERAGE_DIR, 'junit-e2e.xml');
    const unitTmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-unit-v8-'));
    const unitV8Dir = path.join(unitTmpRoot, 'v8');
    const unitReportDir = path.join(unitTmpRoot, 'report');
    fs.mkdirSync(unitV8Dir, { recursive: true });

    try {
        execFileSync('pnpm', ['run', 'compile-tests'], { cwd: ROOT_DIR, stdio: 'inherit' });

        const unitDir = path.join(ROOT_DIR, 'out', 'test', 'unit');
        const unitFiles = fs
            .readdirSync(unitDir)
            .filter((name) => name.endsWith('.test.js'))
            .sort()
            .map((name) => path.join(unitDir, name));

        if (unitFiles.length === 0) {
            throw new Error(`No compiled unit test files found in ${unitDir}`);
        }

        execFileSync(
            process.execPath,
            [
                '--test',
                '--test-reporter=spec',
                '--test-reporter-destination=stdout',
                '--test-reporter=junit',
                `--test-reporter-destination=${unitJunitPath}`,
                ...unitFiles
            ],
            {
                cwd: ROOT_DIR,
                stdio: 'inherit',
                env: {
                    ...process.env,
                    NODE_V8_COVERAGE: unitV8Dir
                }
            }
        );

        const { Report } = loadIstanbulToolchain();
        const unitReport = new Report({
            tempDirectory: unitV8Dir,
            reportsDirectory: unitReportDir,
            reporter: ['json'],
            src: [SRC_DIR],
            all: false,
            excludeNodeModules: true,
            excludeAfterRemap: true,
            exclude: ['**/node_modules/**', '**/.pnpm/**', `${SRC_TEST_DIR}/**`, '**/*.d.ts', '**/types.ts']
        });
        await unitReport.run();

        try {
            execFileSync('pnpm', ['exec', 'vscode-test', '--coverage'], {
                cwd: ROOT_DIR,
                stdio: 'inherit',
                env: {
                    ...process.env,
                    MOCHA_XUNIT_OUTPUT: e2eJunitPath
                }
            });
        } catch (error) {
            if (fs.existsSync(e2eJunitPath)) {
                const rawXml = fs.readFileSync(e2eJunitPath, 'utf8');
                const failures = rawXml.match(/<testcase\b[^>]*>(?:(?!<\/testcase>)[\s\S])*?<failure[\s\S]*?<\/testcase>/g) ?? [];
                for (const block of failures) {
                    console.error(`[coverage] E2E failure:\n${block}`);
                }
            }
            throw error;
        }

        const unitCovJson = path.join(unitReportDir, 'coverage-final.json');
        const e2eCovJson = path.join(COVERAGE_DIR, 'coverage-final.json');
        const trackedFileCount = mergeAndEmitIstanbulReports(
            [unitCovJson, e2eCovJson],
            COVERAGE_DIR,
            ROOT_DIR
        );

        const generatedCobertura = path.join(COVERAGE_DIR, 'cobertura-coverage.xml');
        if (!fs.existsSync(generatedCobertura)) {
            throw new Error(`Expected Cobertura report not found at ${generatedCobertura}`);
        }
        fs.copyFileSync(generatedCobertura, ROOT_COBERTURA);

        const suiteCount = mergeJunitReports([unitJunitPath, e2eJunitPath], ROOT_JUNIT);
        console.log(
            `[coverage] Generated cobertura.xml (${trackedFileCount} tracked src/ files) and junit.xml (${suiteCount} test suites).`
        );
    } finally {
        fs.rmSync(unitTmpRoot, { recursive: true, force: true });
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    main().catch((error) => {
        console.error(
            `[coverage] Error: ${error instanceof Error ? error.message : String(error)}`
        );
        process.exit(1);
    });
}
