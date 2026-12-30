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

function createJsonRpcSession(child: ReturnType<typeof spawn>) {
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

    child.stdout?.on('data', (chunk: Buffer) => {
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
            const bodyStr = buffer.subarray(bodyStart, bodyStart + contentLength).toString('utf8');
            buffer = buffer.subarray(bodyStart + contentLength);
            pushMessage(JSON.parse(bodyStr) as Record<string, unknown>);
        }
    });

    const sendRpc = (payload: Record<string, unknown>): void => {
        const body = Buffer.from(JSON.stringify(payload), 'utf8');
        const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii');
        child.stdin?.write(Buffer.concat([header, body]));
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

    return { sendRpc, waitForMessage };
}

async function withBundledLspSession(
    prefix: string,
    files: Record<string, string>,
    initOptions: Record<string, unknown> | undefined,
    run: (ctx: {
        tmpDir: string;
        uris: Record<string, string>;
        sendRpc: (payload: Record<string, unknown>) => void;
        waitForMessage: (
            predicate: (msg: Record<string, unknown>) => boolean,
            timeoutMs?: number
        ) => Promise<Record<string, unknown>>;
        openDoc: (name: string) => void;
    }) => Promise<void>
): Promise<void> {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    const uris: Record<string, string> = {};
    for (const [name, content] of Object.entries(files)) {
        const fullPath = path.join(tmpDir, name);
        fs.writeFileSync(fullPath, content, 'utf8');
        if (name.endsWith('.lark')) {
            uris[name] = pathToFileURL(fullPath).toString();
        }
    }

    const child = spawn('python3', [ENTRYPOINT_LS], {
        cwd: tmpDir,
        stdio: ['pipe', 'pipe', 'pipe']
    });
    const { sendRpc, waitForMessage } = createJsonRpcSession(child);
    const openDoc = (name: string): void => {
        sendRpc({
            jsonrpc: '2.0',
            method: 'textDocument/didOpen',
            params: {
                textDocument: {
                    uri: uris[name],
                    languageId: 'lark',
                    version: 1,
                    text: files[name]
                }
            }
        });
    };

    try {
        const initParams: Record<string, unknown> = {
            processId: process.pid,
            rootUri: pathToFileURL(tmpDir).toString(),
            capabilities: {}
        };
        if (initOptions) {
            initParams.initializationOptions = initOptions;
        }
        sendRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: initParams });
        const initRes = await waitForMessage((m) => m.id === 1);
        assert.ok(initRes.result);
        sendRpc({ jsonrpc: '2.0', method: 'initialized', params: {} });

        await run({ tmpDir, uris, sendRpc, waitForMessage, openDoc });

        sendRpc({ jsonrpc: '2.0', id: 99, method: 'shutdown', params: null });
        await waitForMessage((m) => m.id === 99);
        sendRpc({ jsonrpc: '2.0', method: 'exit', params: null });
    } finally {
        child.kill();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

describe('Bundled Python Bridges and Static Assets', () => {
    it('reports expected bundled versions for language server (0.9.2) and formatter (0.4.1)', () => {
        const lsVersion = execFileSync('python3', [ENTRYPOINT_LS, '--version'], {
            encoding: 'utf8'
        }).trim();
        const fmtVersion = execFileSync(
            'python3',
            [ENTRYPOINT_FMT, '--use-bundled', '--version'],
            { encoding: 'utf8' }
        ).trim();

        assert.strictEqual(lsVersion, 'Lark Parser Language Server 0.9.2');
        assert.strictEqual(fmtVersion, '0.4.1');
        assert.ok(fs.existsSync(path.join(ROOT_DIR, 'bundled', 'libs', 'interegular')));
    });

    it('wraps inline parenthesized alternation blocks respecting column_limit in formatter 0.4.1', () => {
        const input = [
            'expr: (alpha_branch | beta_branch | gamma_branch | delta_branch) // trailing',
            ''
        ].join('\n');
        const result = runFormatterBridge(input, [
            '--fallback-config-json',
            JSON.stringify({ column_limit: 40 })
        ]);
        assert.strictEqual(result.ok, true);
        assert.strictEqual(result.edits.length, 1);
        const formatted = result.edits[0].newText;
        assert.ok(formatted.includes('// trailing'));
        assert.ok(formatted.split('\n').length > 2);
        assert.ok(formatted.includes('alpha_branch') && formatted.includes('delta_branch'));
    });

    it('formats full documents, ranges, suppression blocks, CRLF input, and relative imports', () => {
        const input =
            '%import ..common.WS\r\n%import ..common.NUMBER\r\nfirst: "a"|"b"\r\n\r\nsecond_rule: NUMBER\r\n%ignore WS\r\n';
        const fullResult = runFormatterBridge(input);

        assert.strictEqual(fullResult.ok, true);
        assert.strictEqual(fullResult.edits.length, 1);
        assert.ok(fullResult.edits[0].newText.includes('%import ..common (NUMBER, WS)'));
        assert.ok(fullResult.edits[0].newText.includes('first       : "a"'));

        // Verify lark-fmt: off / on suppression in v0.4.0
        const suppressedInput = [
            'formatted_rule: "a"|"b"',
            '// lark-fmt: off',
            'unformatted_rule:   "x"  |   "y"',
            '// lark-fmt: on',
            ''
        ].join('\n');
        const suppressedResult = runFormatterBridge(suppressedInput);
        assert.strictEqual(suppressedResult.ok, true);
        assert.strictEqual(suppressedResult.edits.length, 1);
        assert.ok(
            suppressedResult.edits[0].newText.includes('unformatted_rule:   "x"  |   "y"')
        );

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

    it('applies --fallback-config-json only when no project formatter config exists', () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-vscode-fmt-fb-'));
        try {
            const samplePath = path.join(tmpDir, 'grammar.lark');
            const fallbackJson = JSON.stringify({
                alignColons: 'none',
                commentStyle: '#'
            });

            const fallbackRes = runFormatterBridge('// header\nlong_rule: "a"\nx: "b"\n', [
                '--source-path',
                samplePath,
                '--fallback-config-json',
                fallbackJson
            ]);
            assert.strictEqual(fallbackRes.ok, true);
            assert.strictEqual(fallbackRes.edits.length, 1);
            assert.ok(fallbackRes.edits[0].newText.includes('# header'));
            assert.ok(fallbackRes.edits[0].newText.includes('long_rule: "a"'));
            assert.ok(fallbackRes.edits[0].newText.includes('x: "b"'));

            // .lark-formatter.toml must take precedence over --fallback-config-json
            fs.writeFileSync(
                path.join(tmpDir, '.lark-formatter.toml'),
                'align_colons = "trailing"\ncomment_style = "//"\n',
                'utf8'
            );
            const overrideRes = runFormatterBridge('# header\nlong_rule: "a"\nx: "b"\n', [
                '--source-path',
                samplePath,
                '--fallback-config-json',
                fallbackJson
            ]);
            assert.strictEqual(overrideRes.ok, true);
            assert.strictEqual(overrideRes.edits.length, 1);
            assert.ok(overrideRes.edits[0].newText.includes('// header'));
            assert.ok(overrideRes.edits[0].newText.includes('x         : "b"'));
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    it('provides Quick Fix codeAction for undefined symbol on bundled LSP 0.8.0', async () => {
        await withBundledLspSession(
            'lark-vscode-qf-',
            { 'quickfix.lark': 'start: NUMBER\n' },
            { lark: { analysis: { diagnosticsDebounce: 0, modelDebounce: 0 } } },
            async ({ uris, sendRpc, waitForMessage, openDoc }) => {
                openDoc('quickfix.lark');
                await waitForMessage((m) => m.method === 'textDocument/publishDiagnostics');
                sendRpc({
                    jsonrpc: '2.0',
                    id: 2,
                    method: 'textDocument/codeAction',
                    params: {
                        textDocument: { uri: uris['quickfix.lark'] },
                        range: {
                            start: { line: 0, character: 7 },
                            end: { line: 0, character: 13 }
                        },
                        context: { diagnostics: [] }
                    }
                });
                const actionsRes = await waitForMessage((m) => m.id === 2);
                const actions = actionsRes.result as Array<{ title: string }>;
                assert.ok(Array.isArray(actions) && actions.length > 0);
                assert.ok(actions.some((a) => a.title.includes("Import 'NUMBER' from 'common'")));
            }
        );
    });

    it('provides documentImprovements and refactoringEdits on bundled LSP 0.8.0', async () => {
        const grammarText = [
            '%import common.NUMBER',
            'start: expr',
            'expr: term "+" term | term "-" term',
            'term: NUMBER',
            ''
        ].join('\n');
        await withBundledLspSession(
            'lark-vscode-refactoring-',
            { 'refactoring.lark': grammarText },
            { lark: { analysis: { diagnosticsDebounce: 0, modelDebounce: 0 } } },
            async ({ uris, sendRpc, waitForMessage, openDoc }) => {
                const grammarUri = uris['refactoring.lark'];
                openDoc('refactoring.lark');
                await waitForMessage(
                    (m) =>
                        m.method === 'textDocument/publishDiagnostics' &&
                        (m.params as { uri?: string })?.uri === grammarUri
                );
                await new Promise((resolve) => setTimeout(resolve, 150));

                sendRpc({
                    jsonrpc: '2.0',
                    id: 3,
                    method: 'lark/documentImprovements',
                    params: { textDocument: { uri: grammarUri } }
                });
                const impRes = await waitForMessage((m) => m.id === 3);
                const improvements = impRes.result as Array<{ id: string; action: string }>;
                assert.ok(Array.isArray(improvements) && improvements.length > 0);

                sendRpc({
                    jsonrpc: '2.0',
                    id: 4,
                    method: 'lark/refactoringEdits',
                    params: {
                        textDocument: { uri: grammarUri },
                        action: 'extract_rule',
                        range: {
                            start: { line: 2, character: 6 },
                            end: { line: 2, character: 14 }
                        },
                        options: { newName: 'term_plus', replaceAll: false }
                    }
                });
                const editRes = await waitForMessage((m) => m.id === 4);
                const wsEdit = editRes.result as {
                    changes?: Record<string, Array<{ newText: string }>>;
                };
                assert.ok(wsEdit?.changes && Array.isArray(wsEdit.changes[grammarUri]));
                assert.ok(wsEdit.changes[grammarUri].some((e) => e.newText.includes('term_plus')));
            }
        );
    });

    it('communicates with bundled LSP 0.8.0 over JSON-RPC stdio including imports, folding, and semantic tokens', async () => {
        const grammarText = [
            '%import common.WS',
            '%declare abstract_rule',
            'HASH_RE: /#[a-z\\/]+/i',
            'start: HASH_RE // first inline comment',
            '    | abstract_rule -> alias_node // second inline comment',
            '%ignore WS',
            ''
        ].join('\n');
        await withBundledLspSession(
            'lark-vscode-lsp-',
            {
                'sample.lark': grammarText,
                '.lark-formatter.toml': 'align_colons = "none"\ncomment_style = "#"\n'
            },
            {
                lark: {
                    grammar: { importPaths: [] },
                    codeLens: { references: { enabled: true } }
                }
            },
            async ({ uris, sendRpc, waitForMessage, openDoc }) => {
                const grammarUri = uris['sample.lark'];
                openDoc('sample.lark');

                const diagMsg = await waitForMessage(
                    (m) => m.method === 'textDocument/publishDiagnostics'
                );
                const diags = (diagMsg.params as { diagnostics: Array<{ message: string }> })
                    .diagnostics;
                assert.deepStrictEqual(diags, []);

                sendRpc({
                    jsonrpc: '2.0',
                    id: 2,
                    method: 'lark/documentImports',
                    params: { textDocument: { uri: grammarUri } }
                });
                const importsRes = await waitForMessage((m) => m.id === 2);
                const importEntries = importsRes.result as Array<{
                    path: string;
                    isStdlib: boolean;
                    resolvedUri: string | null;
                    symbols: Array<{ name: string; targetUri: string | null }>;
                }>;
                assert.strictEqual(importEntries.length, 1);
                assert.strictEqual(importEntries[0].path, 'common');
                assert.strictEqual(importEntries[0].isStdlib, true);
                assert.ok(importEntries[0].resolvedUri?.endsWith('common.lark'));
                assert.strictEqual(importEntries[0].symbols[0].name, 'WS');

                sendRpc({
                    jsonrpc: '2.0',
                    id: 3,
                    method: 'textDocument/foldingRange',
                    params: { textDocument: { uri: grammarUri } }
                });
                const foldRes = await waitForMessage((m) => m.id === 3);
                const folds = foldRes.result as Array<{ startLine: number; endLine: number }>;
                assert.ok(Array.isArray(folds) && folds.length >= 1);

                sendRpc({
                    jsonrpc: '2.0',
                    id: 4,
                    method: 'textDocument/semanticTokens/full',
                    params: { textDocument: { uri: grammarUri } }
                });
                const semRes = await waitForMessage((m) => m.id === 4);
                const semData = (semRes.result as { data: number[] }).data;
                assert.ok(Array.isArray(semData) && semData.length >= 15);
            }
        );
    });

    it('generates sentences on deep precedence grammars with full start rule parity', async () => {
        const deepGrammar = [
            '// lark-lint: parser=lalr, start=start|query_main',
            'start: query_main',
            'query_main: expr_or',
            'expr_or: expr_and | expr_or "OR" expr_and',
            'expr_and: expr_not | expr_and "AND" expr_not',
            'expr_not: "NOT" expr_not | expr_cmp',
            'expr_cmp: expr_add (("=" | "!=") expr_add)?',
            'expr_add: expr_mul | expr_add "+" expr_mul',
            'expr_mul: expr_unary | expr_mul "*" expr_unary',
            'expr_unary: "-" expr_unary | expr_atom',
            'expr_atom: IDENT | NUMBER | "(" query_main ")"',
            'IDENT: /[a-z]+/',
            'NUMBER: /[0-9]+/',
            '%import common.WS',
            '%ignore WS',
            ''
        ].join('\n');

        await withBundledLspSession(
            'lark-lsp-deep-',
            { 'deep.lark': deepGrammar },
            undefined,
            async ({ uris, sendRpc, waitForMessage, openDoc }) => {
                const grammarUri = uris['deep.lark'];
                openDoc('deep.lark');
                sendRpc({
                    jsonrpc: '2.0',
                    id: 10,
                    method: 'lark/parsePreview',
                    params: { textDocument: { uri: grammarUri }, inputText: 'a + 1' }
                });
                const previewRes = await waitForMessage((m) => m.id === 10);
                const previewRules = (previewRes.result as { availableStartRules: string[] })
                    .availableStartRules;

                sendRpc({
                    jsonrpc: '2.0',
                    id: 11,
                    method: 'lark/generateSentences',
                    params: {
                        textDocument: { uri: grammarUri },
                        count: 6,
                        seed: 7,
                        maxDepth: 25,
                        convergenceFactor: 0.9
                    }
                });
                const genRes = await waitForMessage((m) => m.id === 11);
                const result = genRes.result as {
                    ok: boolean;
                    startRule: string;
                    availableStartRules: string[];
                    sentences: Array<{ valid: boolean }>;
                };
                assert.strictEqual(result.ok, true);
                assert.strictEqual(result.startRule, 'start');
                assert.ok(result.sentences.length >= 1 && result.sentences.length <= 6);
                assert.ok(result.sentences.every((s) => s.valid));
                assert.deepStrictEqual(result.availableStartRules, previewRules);
                assert.ok(result.availableStartRules.includes('expr_atom'));
            }
        );
    });

    it('generates non-empty quoted literals with clean punctuation joining in 0.9.2', async () => {
        const callGrammar = [
            'start: call',
            'call: IDENT "(" STRING "," IDENT "." IDENT ")"',
            'STRING: /\'(?:\\\\.|[^\'\\\\\\r\\n])*\'/',
            'IDENT: /[a-z][a-z0-9_]{1,5}/',
            '%import common.WS',
            '%ignore WS',
            ''
        ].join('\n');

        await withBundledLspSession(
            'lark-lsp-join-',
            { 'call.lark': callGrammar },
            undefined,
            async ({ uris, sendRpc, waitForMessage, openDoc }) => {
                openDoc('call.lark');
                sendRpc({
                    jsonrpc: '2.0',
                    id: 12,
                    method: 'lark/generateSentences',
                    params: { textDocument: { uri: uris['call.lark'] }, count: 6, seed: 11 }
                });
                const genRes = await waitForMessage((m) => m.id === 12);
                const result = genRes.result as {
                    ok: boolean;
                    sentences: Array<{ text: string; valid: boolean }>;
                };
                assert.strictEqual(result.ok, true);
                assert.ok(result.sentences.length >= 1);
                for (const s of result.sentences) {
                    assert.strictEqual(s.valid, true);
                    assert.strictEqual(s.text.includes("''"), false, `Empty literal in: ${s.text}`);
                    assert.strictEqual(s.text.includes(' . '), false, `Loose dot in: ${s.text}`);
                    assert.strictEqual(s.text.includes(' ( '), false, `Loose paren in: ${s.text}`);
                }
            }
        );
    });

    it('validates language configuration regexes, TextMate grammar, icons, and manifest contributions', () => {
        const langConfig = JSON.parse(
            fs.readFileSync(path.join(ROOT_DIR, 'lark.configuration.json'), 'utf8')
        ) as {
            autoClosingPairs: Array<{ open: string }>;
            wordPattern: string;
            folding: { offSide: boolean; markers: { start: string; end: string } };
            indentationRules: { increaseIndentPattern: string; decreaseIndentPattern: string };
            onEnterRules: Array<{ beforeText: string; action: { indent: string } }>;
        };

        assert.strictEqual(
            langConfig.autoClosingPairs.some((p) => p.open === '/'),
            false
        );
        assert.strictEqual(langConfig.folding.offSide, true);

        const wordRe = new RegExp(langConfig.wordPattern);
        assert.ok(wordRe.test('%import'));
        assert.ok(wordRe.test('_WS'));

        const foldStartRe = new RegExp(langConfig.folding.markers.start);
        const foldEndRe = new RegExp(langConfig.folding.markers.end);
        assert.ok(foldStartRe.test('// #region Tokens'));
        assert.ok(foldStartRe.test('# lark-fmt: off'));
        assert.ok(foldEndRe.test('// #endregion'));
        assert.ok(foldEndRe.test('# lark-fmt: on'));

        const incIndentRe = new RegExp(langConfig.indentationRules.increaseIndentPattern);
        assert.ok(incIndentRe.test('?expr{x}.2: // multiline header'));
        assert.strictEqual(incIndentRe.test('expr: NUMBER'), false);

        const onEnterRe = new RegExp(langConfig.onEnterRules[0].beforeText);
        assert.ok(onEnterRe.test('    | NUMBER -> number_node'));

        const tmGrammar = JSON.parse(
            fs.readFileSync(path.join(ROOT_DIR, 'syntaxes', 'lark.json'), 'utf8')
        ) as Record<string, unknown>;
        assert.strictEqual('foldingStartMarker' in tmGrammar, false);
        assert.strictEqual('foldingStopMarker' in tmGrammar, false);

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

        const regexRepo = (tmGrammar.repository as Record<string, Record<string, unknown>>)
            .regexes;
        const regexEndRe = new RegExp(regexRepo.end as string);
        const flagMatch = '/im'.match(regexEndRe);
        assert.ok(flagMatch);
        assert.strictEqual(flagMatch[1], '/');
        assert.strictEqual(flagMatch[2], 'im');

        assert.ok(fs.existsSync(path.join(ROOT_DIR, 'images', '_lark_view_import_dark.svg')));
        assert.ok(fs.existsSync(path.join(ROOT_DIR, 'images', '_lark_view_import_light.svg')));
        assert.ok(fs.existsSync(path.join(ROOT_DIR, 'images', '_lark_view_improvement_dark.svg')));
        assert.ok(
            fs.existsSync(path.join(ROOT_DIR, 'images', '_lark_view_improvement_light.svg'))
        );

        const langContrib = (
            PACKAGE_JSON.contributes.languages as Array<{ firstLine?: string }>
        )[0];
        assert.ok(langContrib.firstLine);
        assert.ok(new RegExp(langContrib.firstLine).test('// -*- mode: lark -*-'));

        const views = (
            PACKAGE_JSON.contributes.views as Record<string, Array<{ id: string }>>
        )['lark-view'].map((v) => v.id);
        assert.deepStrictEqual(views, [
            'lark.rules',
            'lark.terminals',
            'lark.imports',
            'lark.aliases',
            'lark.improvements'
        ]);

        const semanticScopes = (
            PACKAGE_JSON.contributes.semanticTokenScopes as Array<{
                language: string;
                scopes: Record<string, string[]>;
            }>
        )[0];
        assert.strictEqual(semanticScopes.language, 'lark');
        for (const expectedKey of [
            'function',
            'class',
            'parameter',
            'namespace',
            'property',
            'keyword',
            'operator',
            'number'
        ]) {
            assert.ok(Array.isArray(semanticScopes.scopes[expectedKey]));
        }

        const configProps = (
            PACKAGE_JSON.contributes.configuration as { properties: Record<string, unknown> }
        ).properties;
        assert.ok('lark.grammar.importPaths' in configProps);
        assert.ok('lark.codeLens.references.enabled' in configProps);
        assert.ok('lark.codeLens.improvements.enabled' in configProps);
        assert.ok('lark.analysis.parser' in configProps);
        assert.ok('lark.analysis.startRules' in configProps);
        assert.ok('lark.analysis.diagnosticsDebounce' in configProps);
        assert.ok('lark.analysis.modelDebounce' in configProps);
        assert.ok('lark.format.alignColons' in configProps);
        assert.ok('lark.format.commentStyle' in configProps);
    });
});
