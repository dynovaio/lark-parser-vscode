import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import { describe, it } from 'node:test';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { PACKAGE_JSON, PACKAGE_JSON_PATH, ROOT_DIR } from '../../constants';

const SET_BRANDING_SCRIPT = path.join(ROOT_DIR, 'scripts', 'set-branding.mjs');

function runSetBranding(args: string[]): string {
    return execFileSync(process.execPath, [SET_BRANDING_SCRIPT, ...args], {
        cwd: ROOT_DIR,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 10000
    });
}

function buildSyntheticZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
    const localParts: Buffer[] = [];
    const centralParts: Buffer[] = [];
    let localOffset = 0;

    for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name, 'utf8');
        const compressed = zlib.deflateRawSync(entry.data);

        const localHeader = Buffer.alloc(30);
        localHeader.writeUInt32LE(0x04034b50, 0);
        localHeader.writeUInt16LE(20, 4);
        localHeader.writeUInt16LE(0, 6);
        localHeader.writeUInt16LE(8, 8);
        localHeader.writeUInt32LE(0, 10);
        localHeader.writeUInt32LE(0, 14);
        localHeader.writeUInt32LE(compressed.length, 18);
        localHeader.writeUInt32LE(entry.data.length, 22);
        localHeader.writeUInt16LE(nameBuf.length, 26);
        localHeader.writeUInt16LE(0, 28);

        localParts.push(localHeader, nameBuf, compressed);

        const centralHeader = Buffer.alloc(46);
        centralHeader.writeUInt32LE(0x02014b50, 0);
        centralHeader.writeUInt16LE(20, 4);
        centralHeader.writeUInt16LE(20, 6);
        centralHeader.writeUInt16LE(0, 8);
        centralHeader.writeUInt16LE(8, 10);
        centralHeader.writeUInt32LE(0, 12);
        centralHeader.writeUInt32LE(0, 16);
        centralHeader.writeUInt32LE(compressed.length, 20);
        centralHeader.writeUInt32LE(entry.data.length, 24);
        centralHeader.writeUInt16LE(nameBuf.length, 28);
        centralHeader.writeUInt16LE(0, 30);
        centralHeader.writeUInt16LE(0, 32);
        centralHeader.writeUInt16LE(0, 34);
        centralHeader.writeUInt16LE(0, 36);
        centralHeader.writeUInt32LE(0, 38);
        centralHeader.writeUInt32LE(localOffset, 42);

        centralParts.push(centralHeader, nameBuf);
        localOffset += localHeader.length + nameBuf.length + compressed.length;
    }

    const centralDirBuf = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralDirBuf.length, 12);
    eocd.writeUInt32LE(localOffset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

describe('Extension Branding Workflow (DEV default vs PROD VSIX)', () => {
    it('keeps DEV branding in repository default manifest and excludes DEV icon in .vscodeignore', () => {
        assert.strictEqual(PACKAGE_JSON.displayName, 'Lark (DEV)');
        assert.strictEqual(PACKAGE_JSON.icon, 'images/_lark_extension_icon_dev.png');
        assert.strictEqual(
            (PACKAGE_JSON.galleryBanner as { color: string }).color,
            '#fef3c7'
        );

        assert.ok(fs.existsSync(path.join(ROOT_DIR, 'images', '_lark_extension_icon.png')));
        assert.ok(fs.existsSync(path.join(ROOT_DIR, 'images', '_lark_extension_icon_dev.png')));

        const vscodeIgnore = fs.readFileSync(path.join(ROOT_DIR, '.vscodeignore'), 'utf8');
        assert.ok(vscodeIgnore.includes('images/_lark_extension_icon_dev.png'));

        const verifyOut = runSetBranding(['--verify=dev']);
        assert.ok(verifyOut.includes('Verified "dev" manifest branding'));
    });

    it('round-trips dev -> prod -> dev deterministically and rejects mismatched verification', () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-branding-manifest-'));
        try {
            const imagesDir = path.join(tmpDir, 'images');
            fs.mkdirSync(imagesDir, { recursive: true });
            fs.writeFileSync(path.join(imagesDir, '_lark_extension_icon.png'), 'prod');
            fs.writeFileSync(path.join(imagesDir, '_lark_extension_icon_dev.png'), 'dev');

            const originalRaw = fs.readFileSync(PACKAGE_JSON_PATH, 'utf8');
            const tmpManifest = path.join(tmpDir, 'package.json');
            fs.writeFileSync(tmpManifest, originalRaw, 'utf8');

            assert.throws(() => {
                runSetBranding(['--verify=prod', '--manifest', tmpManifest]);
            });

            runSetBranding(['prod', '--manifest', tmpManifest]);
            runSetBranding(['--verify=prod', '--manifest', tmpManifest]);

            const prodPkg = JSON.parse(fs.readFileSync(tmpManifest, 'utf8')) as {
                displayName: string;
                icon: string;
                galleryBanner: { color: string };
            };
            assert.strictEqual(prodPkg.displayName, 'Lark');
            assert.strictEqual(prodPkg.icon, 'images/_lark_extension_icon.png');
            assert.strictEqual(prodPkg.galleryBanner.color, '#f3f4f6');

            assert.throws(() => {
                runSetBranding(['--verify=dev', '--manifest', tmpManifest]);
            });

            runSetBranding(['dev', '--manifest', tmpManifest]);
            runSetBranding(['--verify=dev', '--manifest', tmpManifest]);

            const roundTrippedRaw = fs.readFileSync(tmpManifest, 'utf8');
            assert.strictEqual(roundTrippedRaw, originalRaw);
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    it('verifies VSIX archives and rejects leaked DEV metadata or DEV icon assets', () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-branding-vsix-'));
        try {
            const validVsix = path.join(tmpDir, 'valid-prod.vsix');
            fs.writeFileSync(
                validVsix,
                buildSyntheticZip([
                    {
                        name: 'extension/package.json',
                        data: Buffer.from(
                            JSON.stringify({
                                name: 'vscode-lark-parser',
                                version: '0.5.0',
                                displayName: 'Lark',
                                icon: 'images/_lark_extension_icon.png',
                                galleryBanner: { color: '#f3f4f6', theme: 'light' }
                            }),
                            'utf8'
                        )
                    },
                    {
                        name: 'extension/images/_lark_extension_icon.png',
                        data: Buffer.from('png-bytes', 'utf8')
                    }
                ])
            );

            const out = runSetBranding(['--verify-vsix', validVsix, '--channel=prod']);
            assert.ok(out.includes('Verified "prod" VSIX archive'));

            const leakedIconVsix = path.join(tmpDir, 'leaked-icon.vsix');
            fs.writeFileSync(
                leakedIconVsix,
                buildSyntheticZip([
                    {
                        name: 'extension/package.json',
                        data: Buffer.from(
                            JSON.stringify({
                                name: 'vscode-lark-parser',
                                version: '0.5.0',
                                displayName: 'Lark',
                                icon: 'images/_lark_extension_icon.png',
                                galleryBanner: { color: '#f3f4f6', theme: 'light' }
                            }),
                            'utf8'
                        )
                    },
                    {
                        name: 'extension/images/_lark_extension_icon.png',
                        data: Buffer.from('png-bytes', 'utf8')
                    },
                    {
                        name: 'extension/images/_lark_extension_icon_dev.png',
                        data: Buffer.from('dev-png-bytes', 'utf8')
                    }
                ])
            );

            assert.throws(() => {
                runSetBranding(['--verify-vsix', leakedIconVsix, '--channel=prod']);
            });

            const devNameVsix = path.join(tmpDir, 'dev-name.vsix');
            fs.writeFileSync(
                devNameVsix,
                buildSyntheticZip([
                    {
                        name: 'extension/package.json',
                        data: Buffer.from(
                            JSON.stringify({
                                name: 'vscode-lark-parser',
                                version: '0.5.0',
                                displayName: 'Lark (DEV)',
                                icon: 'images/_lark_extension_icon.png',
                                galleryBanner: { color: '#f3f4f6', theme: 'light' }
                            }),
                            'utf8'
                        )
                    },
                    {
                        name: 'extension/images/_lark_extension_icon.png',
                        data: Buffer.from('png-bytes', 'utf8')
                    }
                ])
            );

            assert.throws(() => {
                runSetBranding(['--verify-vsix', devNameVsix, '--channel=prod']);
            });
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });
});
