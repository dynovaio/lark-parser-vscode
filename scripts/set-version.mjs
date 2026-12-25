import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const newVersion = process.argv[2]?.trim();
if (!newVersion) {
    console.error('Usage: node scripts/set-version.mjs <version>');
    process.exit(1);
}

const pkgPath = path.join(ROOT_DIR, 'package.json');
const content = fs.readFileSync(pkgPath, 'utf8');
const updated = content.replace(
    /^(\s*"version"\s*:\s*)"[^"]+"/m,
    `$1"${newVersion}"`,
);

if (updated === content && !content.includes(`"version": "${newVersion}"`)) {
    console.error('Failed to locate "version" field in package.json');
    process.exit(1);
}

fs.writeFileSync(pkgPath, updated, 'utf8');
console.log(`Updated package.json version to ${newVersion}`);
