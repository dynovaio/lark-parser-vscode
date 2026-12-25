import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function getCurrentVersion() {
    const pkgPath = path.join(ROOT_DIR, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return String(pkg.version).trim();
}

function runCommitizenDryRun() {
    const candidates = [
        ['uvx', ['--from', 'commitizen', 'cz', 'bump', '--dry-run', '--yes']],
        ['cz', ['bump', '--dry-run', '--yes']],
    ];

    for (const [cmd, args] of candidates) {
        const res = spawnSync(cmd, args, {
            cwd: ROOT_DIR,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
        });

        if (!res.error) {
            return `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
        }
    }

    return '';
}

function computeNextVersion() {
    const current = getCurrentVersion();
    if (current === '0.0.0') {
        return '0.1.0';
    }

    const output = runCommitizenDryRun();
    const match = output.match(/bump:\s*version\s+\S+\s*(?:->|→)\s*(\d+\.\d+\.\d+)/);
    if (match) {
        return match[1];
    }

    const parts = current
        .split('-')[0]
        .split('.')
        .map((part) => Number.parseInt(part, 10) || 0);
    while (parts.length < 3) {
        parts.push(0);
    }
    parts[2] += 1;
    return `${parts[0]}.${parts[1]}.${parts[2]}`;
}

process.stdout.write(`${computeNextVersion()}\n`);
