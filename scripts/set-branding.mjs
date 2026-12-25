#!/usr/bin/env node
/**
 * Deterministically switches and verifies extension manifest branding between
 * local development ("dev") and distribution packages ("prod"), including
 * post-package inspection of .vsix ZIP archives.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_MANIFEST_PATH = path.join(DEFAULT_ROOT_DIR, 'package.json');

export const CHANNELS = Object.freeze({
    dev: Object.freeze({
        displayName: 'Lark (DEV)',
        icon: 'images/_lark_extension_icon_dev.png',
        galleryBannerColor: '#fef3c7'
    }),
    prod: Object.freeze({
        displayName: 'Lark',
        icon: 'images/_lark_extension_icon.png',
        galleryBannerColor: '#f3f4f6'
    })
});

export function getChannelSpec(channel) {
    const spec = CHANNELS[channel];
    if (!spec) {
        throw new Error(`Invalid branding channel "${channel}". Expected "dev" or "prod".`);
    }
    return spec;
}

export function applyBrandingToContent(rawContent, channel) {
    const spec = getChannelSpec(channel);

    // Validate input JSON first
    const parsedBefore = JSON.parse(rawContent);
    if (typeof parsedBefore !== 'object' || parsedBefore === null) {
        throw new Error('Manifest content must be a JSON object.');
    }

    let updated = rawContent;

    const displayNameRegex = /^(\s*"displayName"\s*:\s*)"[^"]*"/m;
    if (!displayNameRegex.test(updated)) {
        throw new Error('Failed to locate top-level "displayName" field in package.json.');
    }
    updated = updated.replace(displayNameRegex, `$1${JSON.stringify(spec.displayName)}`);

    const iconRegex = /^(\s*"icon"\s*:\s*)"[^"]*"/m;
    if (!iconRegex.test(updated)) {
        throw new Error('Failed to locate top-level "icon" field in package.json.');
    }
    updated = updated.replace(iconRegex, `$1${JSON.stringify(spec.icon)}`);

    const bannerColorRegex = /("galleryBanner"\s*:\s*\{[\s\S]*?"color"\s*:\s*)"[^"]*"/m;
    if (!bannerColorRegex.test(updated)) {
        throw new Error('Failed to locate "galleryBanner.color" field in package.json.');
    }
    updated = updated.replace(bannerColorRegex, `$1${JSON.stringify(spec.galleryBannerColor)}`);

    // Validate resulting JSON integrity and exact target values
    const parsedAfter = JSON.parse(updated);
    if (
        parsedAfter.displayName !== spec.displayName ||
        parsedAfter.icon !== spec.icon ||
        parsedAfter.galleryBanner?.color !== spec.galleryBannerColor
    ) {
        throw new Error(`Post-update validation failed while applying "${channel}" branding.`);
    }

    return updated;
}

export function applyBranding(manifestPath = DEFAULT_MANIFEST_PATH, channel = 'prod') {
    const rawContent = fs.readFileSync(manifestPath, 'utf8');
    const updatedContent = applyBrandingToContent(rawContent, channel);
    if (updatedContent !== rawContent) {
        fs.writeFileSync(manifestPath, updatedContent, 'utf8');
    }
    return getChannelSpec(channel);
}

export function verifyManifestObject(pkg, channel, label = 'package.json') {
    const spec = getChannelSpec(channel);
    const mismatches = [];

    if (pkg.displayName !== spec.displayName) {
        mismatches.push(
            `displayName is ${JSON.stringify(pkg.displayName)} (expected ${JSON.stringify(spec.displayName)})`
        );
    }
    if (pkg.icon !== spec.icon) {
        mismatches.push(`icon is ${JSON.stringify(pkg.icon)} (expected ${JSON.stringify(spec.icon)})`);
    }
    if (pkg.galleryBanner?.color !== spec.galleryBannerColor) {
        mismatches.push(
            `galleryBanner.color is ${JSON.stringify(pkg.galleryBanner?.color)} (expected ${JSON.stringify(spec.galleryBannerColor)})`
        );
    }

    if (mismatches.length > 0) {
        throw new Error(
            `Branding verification failed for ${label} (expected channel "${channel}"):\n  - ${mismatches.join('\n  - ')}`
        );
    }
}

export function verifyManifestBranding(
    manifestPath = DEFAULT_MANIFEST_PATH,
    channel = 'prod',
    { checkIconExists = true, rootDir = path.dirname(manifestPath) } = {}
) {
    const spec = getChannelSpec(channel);
    const pkg = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    verifyManifestObject(pkg, channel, manifestPath);

    if (checkIconExists) {
        const iconPath = path.resolve(rootDir, spec.icon);
        if (!fs.existsSync(iconPath)) {
            throw new Error(`Referenced icon file does not exist on disk: ${iconPath}`);
        }
    }

    return spec;
}

/**
 * Minimal zero-dependency ZIP Central Directory reader supporting Stored (0)
 * and Deflate (8) entries so .vsix packages can be verified anywhere.
 */
export function readZipEntries(buffer) {
    const EOCD_SIGNATURE = 0x06054b50;
    const CD_SIGNATURE = 0x02014b50;
    const LFH_SIGNATURE = 0x04034b50;

    const minEocdOffset = Math.max(0, buffer.length - 65557);
    let eocdOffset = -1;
    for (let i = buffer.length - 22; i >= minEocdOffset; i -= 1) {
        if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) {
            eocdOffset = i;
            break;
        }
    }

    if (eocdOffset === -1) {
        throw new Error('Invalid ZIP/VSIX archive: End of Central Directory record not found.');
    }

    const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
    const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

    const entries = new Map();
    let offset = cdOffset;

    for (let i = 0; i < totalEntries; i += 1) {
        if (buffer.readUInt32LE(offset) !== CD_SIGNATURE) {
            throw new Error(`Invalid Central Directory header at offset ${offset}.`);
        }

        const compressionMethod = buffer.readUInt16LE(offset + 10);
        const compressedSize = buffer.readUInt32LE(offset + 20);
        const fileNameLength = buffer.readUInt16LE(offset + 28);
        const extraLength = buffer.readUInt16LE(offset + 30);
        const commentLength = buffer.readUInt16LE(offset + 32);
        const localHeaderOffset = buffer.readUInt32LE(offset + 42);

        const entryName = buffer
            .subarray(offset + 46, offset + 46 + fileNameLength)
            .toString('utf8');

        entries.set(entryName, () => {
            if (buffer.readUInt32LE(localHeaderOffset) !== LFH_SIGNATURE) {
                throw new Error(`Invalid Local File Header for "${entryName}".`);
            }
            const lfhNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
            const lfhExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
            const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
            const rawData = buffer.subarray(dataStart, dataStart + compressedSize);

            if (compressionMethod === 0) {
                return rawData;
            }
            if (compressionMethod === 8) {
                return zlib.inflateRawSync(rawData);
            }
            throw new Error(
                `Unsupported ZIP compression method ${compressionMethod} for "${entryName}".`
            );
        });

        offset += 46 + fileNameLength + extraLength + commentLength;
    }

    return entries;
}

export function verifyVsixBranding(vsixPath, channel = 'prod') {
    const spec = getChannelSpec(channel);
    if (!fs.existsSync(vsixPath)) {
        throw new Error(`VSIX archive not found: ${vsixPath}`);
    }

    const zipBuffer = fs.readFileSync(vsixPath);
    const entries = readZipEntries(zipBuffer);

    const manifestExtractor = entries.get('extension/package.json');
    if (!manifestExtractor) {
        throw new Error(`VSIX archive "${vsixPath}" is missing "extension/package.json".`);
    }

    const pkg = JSON.parse(manifestExtractor().toString('utf8'));
    verifyManifestObject(pkg, channel, `${vsixPath} -> extension/package.json`);

    const expectedIconEntry = `extension/${spec.icon}`;
    if (!entries.has(expectedIconEntry)) {
        throw new Error(
            `VSIX archive "${vsixPath}" is missing expected icon "${expectedIconEntry}".`
        );
    }

    if (channel === 'prod') {
        const forbiddenDevIcon = `extension/${CHANNELS.dev.icon}`;
        if (entries.has(forbiddenDevIcon)) {
            throw new Error(
                `Production VSIX archive "${vsixPath}" must not contain development icon "${forbiddenDevIcon}".`
            );
        }
    }

    return {
        version: pkg.version,
        displayName: pkg.displayName,
        icon: pkg.icon
    };
}

function parseCliArgs(argv) {
    const opts = {
        mode: undefined,
        verifyChannel: undefined,
        verifyVsix: undefined,
        channel: 'prod',
        manifestPath: DEFAULT_MANIFEST_PATH
    };

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === 'dev' || arg === 'prod') {
            opts.mode = arg;
        } else if (arg.startsWith('--verify=')) {
            opts.verifyChannel = arg.slice('--verify='.length);
        } else if (arg.startsWith('--verify-vsix=')) {
            opts.verifyVsix = arg.slice('--verify-vsix='.length);
        } else if (arg === '--verify-vsix' && argv[i + 1]) {
            i += 1;
            opts.verifyVsix = argv[i];
        } else if (arg.startsWith('--channel=')) {
            opts.channel = arg.slice('--channel='.length);
        } else if (arg === '--channel' && argv[i + 1]) {
            i += 1;
            opts.channel = argv[i];
        } else if (arg.startsWith('--manifest=')) {
            opts.manifestPath = path.resolve(arg.slice('--manifest='.length));
        } else if (arg === '--manifest' && argv[i + 1]) {
            i += 1;
            opts.manifestPath = path.resolve(argv[i]);
        } else {
            throw new Error(`Unknown argument: "${arg}"`);
        }
    }

    return opts;
}

function runCli() {
    const opts = parseCliArgs(process.argv.slice(2));

    if (opts.mode) {
        const spec = applyBranding(opts.manifestPath, opts.mode);
        console.log(
            `[branding] Applied "${opts.mode}" branding to ${path.relative(process.cwd(), opts.manifestPath) || opts.manifestPath} (displayName=${JSON.stringify(spec.displayName)}, icon=${JSON.stringify(spec.icon)}).`
        );
    }

    if (opts.verifyChannel) {
        const spec = verifyManifestBranding(opts.manifestPath, opts.verifyChannel);
        console.log(
            `[branding] Verified "${opts.verifyChannel}" manifest branding (displayName=${JSON.stringify(spec.displayName)}, icon=${JSON.stringify(spec.icon)}).`
        );
    }

    if (opts.verifyVsix) {
        const info = verifyVsixBranding(path.resolve(opts.verifyVsix), opts.channel);
        console.log(
            `[branding] Verified "${opts.channel}" VSIX archive ${opts.verifyVsix} (version=${info.version}, displayName=${JSON.stringify(info.displayName)}, icon=${JSON.stringify(info.icon)}).`
        );
    }

    if (!opts.mode && !opts.verifyChannel && !opts.verifyVsix) {
        console.error(
            'Usage:\n' +
                '  node scripts/set-branding.mjs <dev|prod> [--manifest <path>]\n' +
                '  node scripts/set-branding.mjs --verify=<dev|prod> [--manifest <path>]\n' +
                '  node scripts/set-branding.mjs --verify-vsix=<file.vsix> [--channel=<prod|dev>]'
        );
        process.exit(1);
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    try {
        runCli();
    } catch (error) {
        console.error(`[branding] Error: ${error instanceof Error ? error.message : String(error)}`);
        process.exit(1);
    }
}
