import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * mystmd hardcodes subprocess checks and template install commands against the
 * `npm`/`npx` binary names. Prepending this temporary shim directory ensures
 * every package-manager call made by mystmd is handled exclusively by `pnpm`.
 */
function createPnpmBackedMystShimDir() {
    const shimDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-myst-pnpm-'));
    const adapterPath = path.join(shimDir, 'pnpm-adapter.mjs');

    fs.writeFileSync(
        adapterPath,
        [
            "import { spawnSync } from 'node:child_process';",
            'const [mode, ...rawArgs] = process.argv.slice(2);',
            'let pnpmArgs = rawArgs;',
            "if (mode === 'exec') {",
            "    pnpmArgs = ['dlx', ...rawArgs];",
            "} else if (rawArgs[0] === 'ci' || rawArgs[0] === 'install' || rawArgs[0] === 'i') {",
            "    const rest = rawArgs.slice(1).filter((arg) => arg !== '--no-audit' && arg !== '--no-fund');",
            "    pnpmArgs = ['install', '--ignore-workspace', ...rest];",
            '}',
            "const res = spawnSync('pnpm', pnpmArgs, { stdio: 'inherit', shell: process.platform === 'win32' });",
            'process.exit(res.status ?? 1);',
            '',
        ].join('\n'),
        'utf8',
    );

    if (process.platform === 'win32') {
        fs.writeFileSync(
            path.join(shimDir, 'npm.cmd'),
            `@echo off\r\n"${process.execPath}" "${adapterPath}" pm %*\r\n`,
            'utf8',
        );
        fs.writeFileSync(
            path.join(shimDir, 'npx.cmd'),
            `@echo off\r\n"${process.execPath}" "${adapterPath}" exec %*\r\n`,
            'utf8',
        );
    } else {
        fs.writeFileSync(
            path.join(shimDir, 'npm'),
            `#!/bin/sh\nexec "${process.execPath}" "${adapterPath}" pm "$@"\n`,
            { mode: 0o755 },
        );
        fs.writeFileSync(
            path.join(shimDir, 'npx'),
            `#!/bin/sh\nexec "${process.execPath}" "${adapterPath}" exec "$@"\n`,
            { mode: 0o755 },
        );
    }

    return shimDir;
}

const env = { ...process.env };
env.HOST ||= '127.0.0.1';

if (!env.NODE_OPTIONS?.includes('--dns-result-order=')) {
    env.NODE_OPTIONS = [env.NODE_OPTIONS, '--dns-result-order=ipv4first']
        .filter(Boolean)
        .join(' ');
}

const shimDir = createPnpmBackedMystShimDir();

try {
    env.PATH = `${shimDir}${path.delimiter}${env.PATH ?? ''}`;

    const mystCli = path.join(ROOT_DIR, 'node_modules', 'mystmd', 'dist', 'myst.cjs');
    const result = spawnSync(process.execPath, [mystCli, ...process.argv.slice(2)], {
        cwd: ROOT_DIR,
        env,
        stdio: 'inherit',
    });

    if (result.error) {
        throw result.error;
    }

    process.exit(result.status ?? 1);
} finally {
    fs.rmSync(shimDir, { recursive: true, force: true });
}
