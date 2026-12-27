import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
    deleteTestCase,
    listTestCaseFiles,
    loadTestCases,
    resolveTestCaseFilePath,
    sanitizeGrammarKey,
    upsertTestCase
} from '../../visualization/testCaseStore';
import {
    buildWebviewCsp,
    buildWebviewDocument,
    createNonce,
    escapeXml,
    isAllowedLarkUri,
    loadWorkspaceCustomCss,
    sanitizeCustomCss
} from '../../webviews/webviewSecurity';

function collectSourceFiles(dir: string): string[] {
    if (!fs.existsSync(dir)) {
        return [];
    }
    const results: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...collectSourceFiles(full));
        } else if (entry.name.endsWith('.ts')) {
            results.push(full);
        }
    }
    return results;
}

describe('webviewSecurity', () => {
    it('generates distinct nonces and builds strict CSP headers', () => {
        const n1 = createNonce();
        const n2 = createNonce();
        assert.notEqual(n1, n2);
        const fakeWebview = { cspSource: 'https://vscode-webview.example' };
        const csp = buildWebviewCsp(fakeWebview as never, n1);
        assert.equal(csp.includes("default-src 'none'"), true);
        assert.equal(csp.includes(`'nonce-${n1}'`), true);
        assert.equal(csp.includes('unsafe-inline'), false);
        assert.equal(csp.includes('unsafe-eval'), false);
    });

    it('escapes XML and validates URIs', () => {
        assert.equal(escapeXml('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
        assert.equal(isAllowedLarkUri('file:///tmp/test.lark'), true);
        assert.equal(isAllowedLarkUri('file:///tmp/test.txt'), false);
        assert.equal(isAllowedLarkUri('javascript:alert(1)'), false);
        assert.equal(isAllowedLarkUri(123), false);
    });

    it('blocks unsafe CSS and path traversal attempts in loadWorkspaceCustomCss', () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-css-test-'));
        try {
            const validPath = path.join(tmpRoot, 'custom.css');
            fs.writeFileSync(validPath, '.rr-label { font-size: 13px; }', 'utf8');
            assert.equal(loadWorkspaceCustomCss(tmpRoot, 'custom.css').includes('font-size: 13px'), true);
            assert.equal(loadWorkspaceCustomCss(tmpRoot, 'missing.css'), '');
            fs.mkdirSync(path.join(tmpRoot, 'dir.css'));
            assert.equal(loadWorkspaceCustomCss(tmpRoot, 'dir.css'), '');
            fs.writeFileSync(path.join(tmpRoot, 'huge.css'), 'a'.repeat(260 * 1024), 'utf8');
            assert.equal(loadWorkspaceCustomCss(tmpRoot, 'huge.css'), '');
            assert.equal(loadWorkspaceCustomCss(tmpRoot, '../../etc/passwd'), '');
            assert.equal(loadWorkspaceCustomCss(tmpRoot, '/etc/passwd'), '');
            assert.equal(loadWorkspaceCustomCss(tmpRoot, 'notes.txt'), '');
            assert.equal(sanitizeCustomCss('@import url("https://evil.test/x.css");'), '');
            assert.equal(sanitizeCustomCss('</style><script>alert(1)</script>'), '');
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    it('builds complete HTML document with nonce and CSP', () => {
        const html = buildWebviewDocument({
            title: 'Test <View>',
            csp: "default-src 'none'",
            nonce: 'abc123',
            scriptUri: 'vscode-webview://app/railroad.js',
            styles: 'body { margin: 0; }',
            body: '<main></main>'
        });
        assert.equal(html.includes('<title>Test &lt;View&gt;</title>'), true);
        assert.equal(html.includes('nonce="abc123"'), true);
    });
});

describe('testCaseStore', () => {
    it('sanitizes traversal names and performs CRUD round-trip safely', () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-cases-test-'));
        try {
            assert.equal(sanitizeGrammarKey('../../evil:name?.lark'), 'evil_name_');
            const resolved = resolveTestCaseFilePath(tmpRoot, '../../evil.lark');
            assert.ok(resolved);
            assert.equal(
                resolved.startsWith(path.resolve(tmpRoot, '.vscode', 'lark-tests') + path.sep),
                true
            );

            assert.deepEqual(loadTestCases(tmpRoot, 'demo.lark'), []);
            const afterAdd = upsertTestCase(tmpRoot, 'demo.lark', {
                id: 'c1',
                name: 'Simple valid input',
                startRule: 'start',
                parser: 'earley',
                lexer: 'auto',
                ambiguity: 'resolve',
                keepAllTokens: false,
                maybePlaceholders: false,
                input: '1 + 2',
                expectedOk: true
            });
            assert.equal(afterAdd.length, 1);

            const afterUpdate = upsertTestCase(tmpRoot, 'demo.lark', {
                ...afterAdd[0],
                name: 'Updated name'
            });
            assert.equal(afterUpdate.length, 1);
            assert.equal(afterUpdate[0].name, 'Updated name');

            const afterDelete = deleteTestCase(tmpRoot, 'demo.lark', 'c1');
            assert.equal(afterDelete.length, 0);
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    it('handles malformed, non-array, invalid-entry, and oversized test files gracefully', () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-cases-edge-'));
        try {
            const dir = path.join(tmpRoot, '.vscode', 'lark-tests');
            fs.mkdirSync(dir, { recursive: true });
            const badPath = resolveTestCaseFilePath(tmpRoot, 'bad.lark')!;
            fs.writeFileSync(badPath, '{not json', 'utf8');
            assert.deepEqual(loadTestCases(tmpRoot, 'bad.lark'), []);

            fs.writeFileSync(badPath, JSON.stringify({ not: 'an array' }), 'utf8');
            assert.deepEqual(loadTestCases(tmpRoot, 'bad.lark'), []);

            fs.writeFileSync(badPath, JSON.stringify([null, { id: 1 }, { id: 'ok', name: 'n', input: 'x', parser: 'bogus', ambiguity: 'bogus' }]), 'utf8');
            const loaded = loadTestCases(tmpRoot, 'bad.lark');
            assert.equal(loaded.length, 1);
            assert.equal(loaded[0].parser, 'earley');
            assert.equal(loaded[0].ambiguity, 'resolve');

            fs.writeFileSync(badPath, 'x'.repeat(2 * 1024 * 1024 + 32), 'utf8');
            assert.deepEqual(loadTestCases(tmpRoot, 'bad.lark'), []);
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    it('lists only .json test case files safely inside .vscode/lark-tests', () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-list-cases-'));
        try {
            assert.deepEqual(listTestCaseFiles(tmpRoot), []);
            const dir = path.join(tmpRoot, '.vscode', 'lark-tests');
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'calc.json'), '[]', 'utf8');
            fs.writeFileSync(path.join(dir, 'alpha.json'), '[]', 'utf8');
            fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignore', 'utf8');
            assert.deepEqual(listTestCaseFiles(tmpRoot), ['alpha', 'calc']);
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });
});

describe('static DOM security scan', () => {
    it('contains zero unsafe DOM sinks in webview-ui, src/webviews, src/testing, and src/visualization', () => {
        const root = path.resolve(__dirname, '..', '..', '..');
        const files = [
            ...collectSourceFiles(path.join(root, 'webview-ui')),
            ...collectSourceFiles(path.join(root, 'src', 'webviews')),
            ...collectSourceFiles(path.join(root, 'src', 'testing')),
            ...collectSourceFiles(path.join(root, 'src', 'visualization'))
        ];
        assert.ok(files.length > 0);
        const forbidden = [
            /\binnerHTML\b/,
            /\bouterHTML\b/,
            /\binsertAdjacentHTML\b/,
            /\bdocument\.write\b/,
            /\beval\s*\(/,
            /\balert\s*\(/,
            /\bconfirm\s*\(/,
            /\bprompt\s*\(/
        ];
        for (const file of files) {
            const content = fs.readFileSync(file, 'utf8');
            for (const pattern of forbidden) {
                assert.equal(
                    pattern.test(content),
                    false,
                    `Forbidden sink ${pattern} found in ${path.relative(root, file)}`
                );
            }
        }
    });
});
