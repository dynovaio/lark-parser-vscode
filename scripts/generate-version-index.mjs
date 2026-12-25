import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES_DIR = path.join(__dirname, 'templates');

function getTemplate(name) {
    return fs.readFileSync(path.join(TEMPLATES_DIR, name), 'utf8');
}

function generateVersionLink({ versionPath, badgeType, badgeText, description }) {
    const formattedPath = versionPath ? `${versionPath}/` : '';
    return getTemplate('version-link.html')
        .replaceAll('{path}', formattedPath)
        .replaceAll('{badge_type}', badgeType)
        .replaceAll('{badge_text}', badgeText)
        .replaceAll('{description}', description);
}

function parseVersionTuple(tag) {
    return tag
        .replace(/^v/, '')
        .split('.')
        .map((part) => (/^\d+$/.test(part) ? Number.parseInt(part, 10) : 0));
}

function findVersions(publicDir) {
    const hasDev = fs.existsSync(path.join(publicDir, 'dev')) && fs.statSync(path.join(publicDir, 'dev')).isDirectory();
    const hasStable =
        fs.existsSync(path.join(publicDir, 'stable')) && fs.statSync(path.join(publicDir, 'stable')).isDirectory();

    const taggedVersions = [];
    if (fs.existsSync(publicDir)) {
        for (const entry of fs.readdirSync(publicDir, { withFileTypes: true })) {
            if (entry.isDirectory() && /^v\d+\.\d+\.\d+/.test(entry.name)) {
                taggedVersions.push(entry.name);
            }
        }
    }

    taggedVersions.sort((a, b) => {
        const tupleA = parseVersionTuple(a);
        const tupleB = parseVersionTuple(b);
        const len = Math.max(tupleA.length, tupleB.length);
        for (let i = 0; i < len; i += 1) {
            const diff = (tupleB[i] ?? 0) - (tupleA[i] ?? 0);
            if (diff !== 0) {
                return diff;
            }
        }
        return 0;
    });

    return { hasDev, hasStable, taggedVersions };
}

export function generateIndexHtml(publicDir = path.resolve('public')) {
    const { hasDev, hasStable, taggedVersions } = findVersions(publicDir);
    const mainVersionsHtml = [];

    if (hasStable) {
        mainVersionsHtml.push(
            generateVersionLink({
                versionPath: 'stable',
                badgeType: 'stable',
                badgeText: 'STABLE',
                description: 'Current version (stable)',
            }),
        );
    }

    if (hasDev) {
        mainVersionsHtml.push(
            generateVersionLink({
                versionPath: 'dev',
                badgeType: 'dev',
                badgeText: 'DEV',
                description: 'Development (latest unstable features)',
            }),
        );
    }

    let taggedVersionsSection = '';
    if (taggedVersions.length > 0) {
        const versionLinks = taggedVersions.map((version) =>
            generateVersionLink({
                versionPath: version,
                badgeType: 'version',
                badgeText: 'TAG',
                description: version,
            }),
        );
        taggedVersionsSection = getTemplate('tagged-section.html').replace(
            '<!-- VERSION_LINKS -->',
            versionLinks.join('\n'),
        );
    }

    return getTemplate('version-index.html')
        .replace('<!-- MAIN_VERSIONS -->', mainVersionsHtml.join('\n'))
        .replace('<!-- TAGGED_VERSIONS_SECTION -->', taggedVersionsSection);
}

export function generateRedirectHtml(publicDir = path.resolve('public')) {
    const { hasDev, hasStable } = findVersions(publicDir);
    const targetPath = hasStable ? 'stable/' : hasDev ? 'dev/' : 'versions.html';
    const targetLabel = hasStable ? 'stable' : hasDev ? 'development' : 'available';

    return getTemplate('redirect.html')
        .replaceAll('{target_path}', targetPath)
        .replaceAll('{target_label}', targetLabel);
}

function parseArgs(argv) {
    let publicDir = path.resolve('public');
    let output = '';
    let redirectOutput = '';
    let dryRun = false;

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--public-dir' && argv[i + 1]) {
            publicDir = path.resolve(argv[i + 1]);
            i += 1;
        } else if (arg === '--output' && argv[i + 1]) {
            output = path.resolve(argv[i + 1]);
            i += 1;
        } else if (arg === '--redirect-output' && argv[i + 1]) {
            redirectOutput = path.resolve(argv[i + 1]);
            i += 1;
        } else if (arg === '--dry-run') {
            dryRun = true;
        }
    }

    return { publicDir, output, redirectOutput, dryRun };
}

const { publicDir, output, redirectOutput, dryRun } = parseArgs(process.argv.slice(2));
const indexHtml = generateIndexHtml(publicDir);
const redirectHtml = generateRedirectHtml(publicDir);

if (dryRun) {
    console.log('Dry run mode - showing preview\n');
    console.log(indexHtml.length > 500 ? `${indexHtml.slice(0, 500)}...` : indexHtml);
} else {
    if (output) {
        fs.mkdirSync(path.dirname(output), { recursive: true });
        fs.writeFileSync(output, indexHtml, 'utf8');
        console.log(`Generated: ${output}`);
    } else {
        process.stdout.write(indexHtml);
    }

    if (redirectOutput) {
        fs.mkdirSync(path.dirname(redirectOutput), { recursive: true });
        fs.writeFileSync(redirectOutput, redirectHtml, 'utf8');
        console.log(`Generated: ${redirectOutput}`);
    }
}
