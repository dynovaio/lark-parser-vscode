#!/usr/bin/env node
/**
 * Builds and packages a distribution .vsix locally using "prod" branding
 * (supporting optional --pre-release and -o <output>), verifies the resulting
 * .vsix archive, and always restores package.json back to its original ("dev")
 * state so the Git working tree remains clean.
 */

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyBranding, verifyManifestBranding, verifyVsixBranding } from './set-branding.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'package.json');

function parseArgs(argv) {
    let preRelease = false;
    let skipBuild = false;
    let outputPath;

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--') {
            continue;
        } else if (arg === '--pre-release') {
            preRelease = true;
        } else if (arg === '--skip-build') {
            skipBuild = true;
        } else if ((arg === '-o' || arg === '--out') && argv[i + 1]) {
            i += 1;
            outputPath = argv[i];
        } else if (arg.startsWith('--out=')) {
            outputPath = arg.slice('--out='.length);
        } else {
            throw new Error(`Unsupported argument: "${arg}"`);
        }
    }

    return { preRelease, skipBuild, outputPath };
}

function main() {
    const { preRelease, skipBuild, outputPath } = parseArgs(process.argv.slice(2));
    const originalManifest = fs.readFileSync(MANIFEST_PATH, 'utf8');
    const pkg = JSON.parse(originalManifest);

    const resolvedOutput = path.resolve(
        ROOT_DIR,
        outputPath ?? `${pkg.name}-${pkg.version}${preRelease ? '-prerelease' : ''}.vsix`
    );

    const restoreManifest = () => {
        try {
            if (fs.readFileSync(MANIFEST_PATH, 'utf8') !== originalManifest) {
                fs.writeFileSync(MANIFEST_PATH, originalManifest, 'utf8');
            }
        } catch {
            // Best-effort restore on signal exit
        }
    };

    const handleSignal = (signal) => {
        restoreManifest();
        process.exit(signal === 'SIGINT' ? 130 : 143);
    };

    process.once('SIGINT', handleSignal);
    process.once('SIGTERM', handleSignal);

    try {
        if (!skipBuild) {
            execFileSync('pnpm', ['run', 'bundle:python'], { cwd: ROOT_DIR, stdio: 'inherit' });
            execFileSync('pnpm', ['run', 'package'], { cwd: ROOT_DIR, stdio: 'inherit' });
        }

        applyBranding(MANIFEST_PATH, 'prod');
        verifyManifestBranding(MANIFEST_PATH, 'prod', { rootDir: ROOT_DIR });

        const vsceArgs = ['exec', 'vsce', 'package', '--no-dependencies'];
        if (preRelease) {
            vsceArgs.push('--pre-release');
        }
        vsceArgs.push('-o', resolvedOutput);

        execFileSync('pnpm', vsceArgs, { cwd: ROOT_DIR, stdio: 'inherit' });

        const info = verifyVsixBranding(resolvedOutput, 'prod');
        console.log(
            `[package-vsix] Successfully packaged and verified ${path.relative(ROOT_DIR, resolvedOutput)} (version=${info.version}, displayName=${JSON.stringify(info.displayName)}, preRelease=${preRelease}).`
        );
    } finally {
        process.removeListener('SIGINT', handleSignal);
        process.removeListener('SIGTERM', handleSignal);
        restoreManifest();
    }
}

try {
    main();
} catch (error) {
    console.error(`[package-vsix] Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
}
