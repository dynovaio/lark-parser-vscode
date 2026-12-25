import * as assert from 'assert';
import { execFileSync, spawn } from 'child_process';
import * as fs from 'fs';
import { describe, it } from 'node:test';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { PACKAGE_JSON, PYTHON_BUNDLED_DIR, ROOT_DIR } from '../../constants';

const ENTRYPOINT_LS = path.join(PYTHON_BUNDLED_DIR, 'entrypoint.py');
const ENTRYPOINT_FMT = path.join(PYTHON_BUNDLED_DIR, 'formatter_entrypoint.py');

interface IBridgeEdit {
    range: {
        start: { line: number; character: number };
        end: { line: number; character: number };
    };
    newText: string;
}

interface IBridgeOutput {
    ok: boolean;
    edits: IBridgeEdit[];
    error?: string;
}

function runFormatterBridge(source: string, extraArgs: string[] = []): IBridgeOutput {
    const stdout = execFileSync(
        'python3',
        [ENTRYPOINT_FMT, '--use-bundled', ...extraArgs],
        {
            input: source,
            encoding: 'utf8',
            timeout: 10000
        }
    );
    return JSON.parse(stdout) as IBridgeOutput;
}

describe('Bundled Python Bridges and Static Assets', () => {
    it('reports expected bundled versions for language server (0.5.1) and formatter (0.2.1)', () => {
        const lsVersion = execFileSync('python3', [ENTRYPOINT_LS, '--version'], {
            encoding: 'utf8'
        }).trim();
        const fmtVersion = execFileSync(
            'python3',
            [ENTRYPOINT_FMT, '--use-bundled', '--version'],
            { encoding: 'utf8' }
        ).trim();

        assert.strictEqual(lsVersion, 'Lark Parser Language Server 0.5.1');
        assert.strictEqual(fmtVersion, '0.2.1');
    });

    it('formats full documents, ranges, CRLF input, and multi-dot relative imports', () => {
        const input = '%import ..common.WS\r\n%import ..common.NUMBER\r\nfirst: "a"|"b"\r\n\r\nsecond_rule: NUMBER\r\n%ignore WS\r\n';
        const fullResult = runFormatterBridge(input);

        assert.strictEqual(fullResult.ok, true);
        assert.strictEqual(fullResult.edits.length, 1);
        assert.ok(fullResult.edits[0].newText.includes('%import ..common (NUMBER, WS)'));
        assert.ok(fullResult.edits[0].newText.includes('first       : "a"'));

        const rangeInput = 'first: "a"|"b"\n\nsecond_rule: "c"|"d"\n';
        const rangeResult = runFormatterBridge(rangeInput, [
            '--start-line',
            '0',
            '--end-line',
            '0',
            '--end-character',
            '14'
        ]);

        assert.strictEqual(rangeResult.ok, true);
        assert.strictEqual(rangeResult.edits.length, 1);
        assert.strictEqual(rangeResult.edits[0].range.start.line, 0);
        assert.strictEqual(rangeResult.edits[0].range.end.line, 1);
        assert.ok(rangeResult.edits[0].newText.includes('first       : "a"'));
    });

    it('discovers .lark-formatter.toml via --source-path and preserves invalid buffers', () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-vscode-fmt-'));
        try {
            fs.writeFileSync(
                path.join(tmpDir, '.lark-formatter.toml'),
                'align_colons = "none"\ncomment_style = "#"\n',
                'utf8'
            );
            const samplePath = path.join(tmpDir, 'grammar.lark');
            const res = runFormatterBridge('// header\nlong_rule: "a"\nx: "b"\n', [
                '--source-path',
                samplePath
            ]);

            assert.strictEqual(res.ok, true);
            assert.strictEqual(res.edits.length, 1);
            assert.ok(res.edits[0].newText.includes('# header'));
            assert.ok(res.edits[0].newText.includes('long_rule: "a"'));
            assert.ok(res.edits[0].newText.includes('x: "b"'));

            const broken = runFormatterBridge('broken rule :::\n', ['--source-path', samplePath]);
            assert.strictEqual(broken.ok, false);
            assert.deepStrictEqual(broken.edits, []);
            assert.ok(typeof broken.error === 'string' && broken.error.length > 0);
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    it('communicates with bundled LSP server over JSON-RPC stdio without false parse errors', async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-vscode-lsp-'));
        const grammarPath = path.join(tmpDir, 'sample.lark');
        const grammarUri = pathToFileURL(grammarPath).toString();
        const grammarText = [
            '%declare abstract_rule',
            'HASH_RE: /#[a-z]+/',
            'start: HASH_RE // first inline comment',
            '    | abstract_rule // second inline comment',
            ''
        ].join('\n');

        fs.writeFileSync(
            path.join(tmpDir, '.lark-formatter.toml'),
            'align_colons = "none"\ncomment_style = "#"\n',
            'utf8'
        );
        fs.writeFileSync(grammarPath, grammarText, 'utf8');

        const child = spawn('python3', [ENTRYPOINT_LS], {
            cwd: tmpDir,
            stdio: ['pipe', 'pipe', 'pipe']
        });

        const messages: Record<string, unknown>[] = [];
        const waiters: Array<(msg: Record<string, unknown>) => boolean> = [];
        let buffer = Buffer.alloc(0);

        const pushMessage = (msg: Record<string, unknown>): void => {
            messages.push(msg);
            for (let i = waiters.length - 1; i >= 0; i--) {
                if (waiters[i](msg)) {
                    waiters.splice(i, 1);
                }
            }
        };

        child.stdout.on('data', (chunk: Buffer) => {
            buffer = Buffer.concat([buffer, chunk]);
            while (true) {
                const headerEnd = buffer.indexOf('\r\n\r\n');
                if (headerEnd === -1) {
                    break;
                }
                const headerStr = buffer.subarray(0, headerEnd).toString('ascii');
                const match = headerStr.match(/Content-Length:\s*(\d+)/i);
                if (!match) {
                    break;
                }
                const contentLength = parseInt(match[1], 10);
                const bodyStart = headerEnd + 4;
                if (buffer.length < bodyStart + contentLength) {
                    break;
                }
                const bodyStr = buffer
                    .subarray(bodyStart, bodyStart + contentLength)
                    .toString('utf8');
                buffer = buffer.subarray(bodyStart + contentLength);
                pushMessage(JSON.parse(bodyStr) as Record<string, unknown>);
            }
        });

        const sendRpc = (payload: Record<string, unknown>): void => {
            const body = Buffer.from(JSON.stringify(payload), 'utf8');
            const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii');
            child.stdin.write(Buffer.concat([header, body]));
        };

        const waitForMessage = (
            predicate: (msg: Record<string, unknown>) => boolean,
            timeoutMs: number = 10000
        ): Promise<Record<string, unknown>> => {
            const existing = messages.find(predicate);
            if (existing) {
                return Promise.resolve(existing);
            }

            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                    reject(new Error('Timed out waiting for LSP JSON-RPC message'));
                }, timeoutMs);

                waiters.push((msg) => {
                    if (predicate(msg)) {
                        clearTimeout(timer);
                        resolve(msg);
                        return true;
                    }
                    return false;
                });
            });
        };

        try {
            sendRpc({
                jsonrpc: '2.0',
                id: 1,
                method: 'initialize',
                params: {
                    processId: process.pid,
                    rootUri: pathToFileURL(tmpDir).toString(),
                    capabilities: {}
                }
            });

            const initRes = await waitForMessage((m) => m.id === 1);
            const capabilities = (initRes.result as { capabilities: Record<string, unknown> })
                .capabilities;
            assert.ok(capabilities.documentFormattingProvider);
            assert.ok(capabilities.documentRangeFormattingProvider);
            assert.ok(capabilities.documentSymbolProvider);

            sendRpc({ jsonrpc: '2.0', method: 'initialized', params: {} });
            sendRpc({
                jsonrpc: '2.0',
                method: 'textDocument/didOpen',
                params: {
                    textDocument: {
                        uri: grammarUri,
                        languageId: 'lark',
                        version: 1,
                        text: grammarText
                    }
                }
            });

            const diagMsg = await waitForMessage(
                (m) => m.method === 'textDocument/publishDiagnostics'
            );
            const diags = (
                diagMsg.params as { diagnostics: Array<{ message: string }> }
            ).diagnostics;
            assert.deepStrictEqual(diags, []);

            sendRpc({
                jsonrpc: '2.0',
                id: 2,
                method: 'textDocument/documentSymbol',
                params: { textDocument: { uri: grammarUri } }
            });
            const symRes = await waitForMessage((m) => m.id === 2);
            const symNames = (symRes.result as Array<{ name: string }>).map((s) => s.name);
            assert.ok(symNames.includes('start'));
            assert.ok(symNames.includes('abstract_rule'));
            assert.ok(symNames.includes('HASH_RE'));

            sendRpc({
                jsonrpc: '2.0',
                id: 3,
                method: 'textDocument/formatting',
                params: {
                    textDocument: { uri: grammarUri },
                    options: { tabSize: 4, insertSpaces: true }
                }
            });
            const fmtRes = await waitForMessage((m) => m.id === 3);
            const edits = fmtRes.result as Array<{ newText: string }>;
            assert.strictEqual(edits.length, 1);
            assert.ok(edits[0].newText.includes('# first inline comment'));

            sendRpc({ jsonrpc: '2.0', id: 4, method: 'shutdown', params: null });
            await waitForMessage((m) => m.id === 4);
            sendRpc({ jsonrpc: '2.0', method: 'exit', params: null });
        } finally {
            child.kill();
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    it('validates TextMate grammar patterns, language configuration, and manifest invariants', () => {
        const langConfig = JSON.parse(
            fs.readFileSync(path.join(ROOT_DIR, 'lark.configuration.json'), 'utf8')
        ) as { autoClosingPairs: Array<{ open: string }> };
        assert.strictEqual(
            langConfig.autoClosingPairs.some((p) => p.open === '/'),
            false
        );

        const tmGrammar = JSON.parse(
            fs.readFileSync(path.join(ROOT_DIR, 'syntaxes', 'lark.json'), 'utf8')
        ) as Record<string, unknown>;
        let compiledPatterns = 0;
        const walk = (node: unknown): void => {
            if (!node || typeof node !== 'object') {
                return;
            }
            const record = node as Record<string, unknown>;
            for (const key of ['match', 'begin', 'end', 'while']) {
                if (typeof record[key] === 'string') {
                    new RegExp(record[key] as string, 'm');
                    compiledPatterns++;
                }
            }
            for (const value of Object.values(record)) {
                walk(value);
            }
        };
        walk(tmGrammar);
        assert.ok(compiledPatterns >= 50);

        const contributedCommands = (
            PACKAGE_JSON.contributes.commands as Array<{ command: string }>
        ).map((c) => c.command);
        assert.strictEqual(
            contributedCommands.includes('lark-parser.removeBundledEnvironment'),
            false
        );
        assert.deepStrictEqual(PACKAGE_JSON.activationEvents, []);
    });
});
