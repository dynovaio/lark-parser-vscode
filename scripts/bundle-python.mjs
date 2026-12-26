#!/usr/bin/env node
/**
 * Deterministically bundles pure-Python wheels for lark-parser-language-server
 * and lark-parser-formatter into bundled/libs/ using package.json as SSOT.
 *
 * Stable releases (X.Y.Z) resolve exclusively from official PyPI. If a `.devN`
 * version is specified during cross-repo pre-release testing, the corresponding
 * SoftButterfly GitLab PyPI Registry index is appended automatically. An
 * optional `LARK_LS_WHEEL_SOURCE` directory can also be passed via environment
 * variable for offline local wheel testing.
 */

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PACKAGE_JSON_PATH = path.join(ROOT_DIR, 'package.json');
const BUNDLED_DIR = path.join(ROOT_DIR, 'bundled');
const LIBS_DIR = path.join(BUNDLED_DIR, 'libs');

const GITLAB_LS_PYPI_SIMPLE = 'https://gitlab.com/api/v4/projects/74881385/packages/pypi/simple';
const GITLAB_FMT_PYPI_SIMPLE = 'https://gitlab.com/api/v4/projects/82107245/packages/pypi/simple';

function hasCommand(cmd, args = ['--version']) {
    try {
        execFileSync(cmd, args, { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
}

function isDevVersion(version) {
    return /(?:[.-]dev\d*)/i.test(String(version));
}

function cleanArtifacts(dirPath) {
    if (!fs.existsSync(dirPath)) {
        return;
    }

    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === '__pycache__') {
                fs.rmSync(fullPath, { recursive: true, force: true });
            } else {
                cleanArtifacts(fullPath);
            }
        } else if (/\.(pyc|pyo|pyd)$/i.test(entry.name)) {
            fs.rmSync(fullPath, { force: true });
        }
    }
}

function buildExtraSourceArgs(lsVersion, fmtVersion, isUv) {
    const extraIndexes = [];
    if (isDevVersion(lsVersion)) {
        extraIndexes.push(GITLAB_LS_PYPI_SIMPLE);
    }
    if (isDevVersion(fmtVersion)) {
        extraIndexes.push(GITLAB_FMT_PYPI_SIMPLE);
    }

    const args = [];
    for (const indexUrl of extraIndexes) {
        args.push('--extra-index-url', indexUrl);
    }
    if (isUv && extraIndexes.length > 0) {
        args.push('--index-strategy', 'unsafe-best-match');
    }

    const localWheelSource = process.env.LARK_LS_WHEEL_SOURCE?.trim();
    if (localWheelSource) {
        args.push('--find-links', path.resolve(ROOT_DIR, localWheelSource));
    }

    return args;
}

function main() {
    const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf8'));
    const lsPkg = pkg.languageServerInfo?.package;
    const fmtPkg = pkg.languageServerInfo?.formatterPackage;

    if (!lsPkg?.name || !lsPkg?.version || !fmtPkg?.name || !fmtPkg?.version) {
        throw new Error(
            'Missing languageServerInfo.package or languageServerInfo.formatterPackage in package.json'
        );
    }

    const specs = [
        `${lsPkg.name}==${lsPkg.version}`,
        `${fmtPkg.name}==${fmtPkg.version}`
    ];

    console.log(`[bundle:python] Cleaning ${LIBS_DIR}...`);
    fs.rmSync(LIBS_DIR, { recursive: true, force: true });
    fs.mkdirSync(LIBS_DIR, { recursive: true });

    console.log(`[bundle:python] Installing pure-Python wheels: ${specs.join(', ')}`);

    if (hasCommand('uv')) {
        const sourceArgs = buildExtraSourceArgs(lsPkg.version, fmtPkg.version, true);
        execFileSync(
            'uv',
            [
                'pip',
                'install',
                '--target',
                LIBS_DIR,
                '--python-version',
                '3.11',
                '--refresh',
                '--only-binary=:all:',
                '--no-compile',
                ...sourceArgs,
                ...specs
            ],
            { stdio: 'inherit', cwd: ROOT_DIR }
        );
    } else if (hasCommand('python3')) {
        const sourceArgs = buildExtraSourceArgs(lsPkg.version, fmtPkg.version, false);
        execFileSync(
            'python3',
            [
                '-m',
                'pip',
                'install',
                '--target',
                LIBS_DIR,
                '--only-binary=:all:',
                '--no-compile',
                '--upgrade',
                ...sourceArgs,
                ...specs
            ],
            { stdio: 'inherit', cwd: ROOT_DIR }
        );
    } else {
        throw new Error('Neither "uv" nor "python3" was found in PATH to bundle Python wheels.');
    }

    // Remove console-script wrappers and uv lockfiles from bundled target
    const binDir = path.join(LIBS_DIR, 'bin');
    if (fs.existsSync(binDir)) {
        fs.rmSync(binDir, { recursive: true, force: true });
    }
    const uvLockFile = path.join(LIBS_DIR, '.lock');
    if (fs.existsSync(uvLockFile)) {
        fs.rmSync(uvLockFile, { force: true });
    }

    cleanArtifacts(LIBS_DIR);

    const requiredDirs = ['lark_parser_language_server', 'lark_parser_formatter'];
    for (const modName of requiredDirs) {
        const modPath = path.join(LIBS_DIR, modName);
        if (!fs.existsSync(modPath)) {
            throw new Error(`Expected bundled Python module "${modName}" not found at ${modPath}`);
        }
    }

    console.log('[bundle:python] Python dependencies bundled successfully.');
}

main();
