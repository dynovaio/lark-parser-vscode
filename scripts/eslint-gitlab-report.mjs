import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const outputIdx = process.argv.indexOf('--output');
const outputFile =
    outputIdx !== -1 && process.argv[outputIdx + 1]
        ? path.resolve(process.argv[outputIdx + 1])
        : path.join(ROOT_DIR, 'gl-code-quality-report.json');

const eslint = new ESLint({ cwd: ROOT_DIR });
const results = await eslint.lintFiles([
    'src',
    'scripts',
    '_site/plugins',
    'esbuild.mjs',
    'eslint.config.mjs',
    '.vscode-test.mjs'
]);

const report = [];
for (const fileResult of results) {
    const relPath = path.relative(ROOT_DIR, fileResult.filePath).split(path.sep).join('/');
    for (const msg of fileResult.messages) {
        const ruleId = msg.ruleId ?? 'eslint/syntax';
        const line = msg.line ?? 1;
        const column = msg.column ?? 1;
        const fingerprint = crypto
            .createHash('md5')
            .update(`${relPath}:${line}:${column}:${ruleId}:${msg.message}`)
            .digest('hex');

        report.push({
            description: msg.message,
            check_name: ruleId,
            fingerprint,
            severity: msg.severity === 2 ? 'major' : 'minor',
            location: {
                path: relPath,
                lines: {
                    begin: line,
                },
            },
        });
    }
}

fs.writeFileSync(outputFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(`Generated GitLab Code Quality report (${report.length} findings): ${outputFile}`);
