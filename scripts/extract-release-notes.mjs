import fs from 'node:fs';
import path from 'node:path';

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractReleaseNotes(changelog, versionTag) {
    const bareVersion = versionTag.replace(/^v/, '');
    const candidates = [
        `v${bareVersion}`,
        `[${bareVersion}]`,
        `[v${bareVersion}]`,
        bareVersion,
    ];

    for (const candidate of candidates) {
        const pattern = new RegExp(
            `(?:^|\\n)##\\s+${escapeRegExp(candidate)}(?:\\s+[^\\n]*)?\\n([\\s\\S]*?)(?=\\n##\\s+|$)`,
        );
        const match = changelog.match(pattern);
        if (match) {
            return match[1].trim();
        }
    }

    return '';
}

function parseArgs(argv) {
    let version = '';
    let changelogPath = 'CHANGELOG.md';
    let outputPath = 'release_notes.md';

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--changelog' && argv[i + 1]) {
            changelogPath = argv[i + 1];
            i += 1;
        } else if (arg === '--output' && argv[i + 1]) {
            outputPath = argv[i + 1];
            i += 1;
        } else if (!arg.startsWith('-') && !version) {
            version = arg;
        }
    }

    return { version, changelogPath, outputPath };
}

const { version, changelogPath, outputPath } = parseArgs(process.argv.slice(2));
if (!version) {
    console.error('Usage: node scripts/extract-release-notes.mjs <tag> [--changelog CHANGELOG.md] [--output release_notes.md]');
    process.exit(1);
}

const resolvedChangelog = path.resolve(changelogPath);
if (!fs.existsSync(resolvedChangelog)) {
    console.error(`Error: ${changelogPath} not found`);
    process.exit(1);
}

const content = fs.readFileSync(resolvedChangelog, 'utf8');
const notes = extractReleaseNotes(content, version);

if (!notes) {
    console.warn(`Warning: no release notes found for ${version}`);
}

const resolvedOutput = path.resolve(outputPath);
fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });
fs.writeFileSync(resolvedOutput, `${notes}\n`, 'utf8');
console.log(`Extracted release notes for ${version} to ${outputPath}`);
