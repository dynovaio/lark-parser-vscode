import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollUntil<T>(
    fn: () => PromiseLike<T | undefined>,
    predicate: (val: T | undefined) => boolean,
    timeoutMs: number = 15000,
    intervalMs: number = 250
): Promise<T | undefined> {
    const deadline = Date.now() + timeoutMs;
    let lastValue: T | undefined;
    while (Date.now() < deadline) {
        lastValue = await fn();
        if (predicate(lastValue)) {
            return lastValue;
        }
        await sleep(intervalMs);
    }
    return lastValue;
}

function applyTextEditsToString(source: string, edits: vscode.TextEdit[]): string {
    const lines = source.split('\n');
    const offsetAt = (pos: vscode.Position): number => {
        let offset = 0;
        for (let i = 0; i < pos.line; i++) {
            offset += lines[i].length + 1;
        }
        return offset + pos.character;
    };

    const sorted = [...edits].sort((a, b) => offsetAt(b.range.start) - offsetAt(a.range.start));
    let output = source;
    for (const edit of sorted) {
        const start = offsetAt(edit.range.start);
        const end = offsetAt(edit.range.end);
        output = output.slice(0, start) + edit.newText + output.slice(end);
    }
    return output;
}

suite('Lark Extension E2E Test Suite', () => {
    let tmpDir: string;

    suiteSetup(async () => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-vscode-e2e-'));
        fs.writeFileSync(
            path.join(tmpDir, '.lark-formatter.toml'),
            'align_colons = "none"\ncomment_style = "#"\n',
            'utf8'
        );

        await vscode.workspace
            .getConfiguration('lark')
            .update('server.enabled', true, vscode.ConfigurationTarget.Global);

        const ext = vscode.extensions.getExtension('dynova.vscode-lark-parser');
        assert.ok(ext, 'Extension dynova.vscode-lark-parser must be discoverable');
        if (!ext.isActive) {
            await ext.activate();
        }
    });

    suiteTeardown(async () => {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await vscode.workspace
            .getConfiguration('lark')
            .update('server.enabled', undefined, vscode.ConfigurationTarget.Global);
        if (tmpDir && fs.existsSync(tmpDir)) {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    test('activates extension and registers expected commands', async () => {
        const ext = vscode.extensions.getExtension('dynova.vscode-lark-parser');
        assert.ok(ext?.isActive);

        const registeredCommands = await vscode.commands.getCommands(true);
        assert.ok(registeredCommands.includes('lark-parser.showLogs'));
        assert.ok(registeredCommands.includes('lark-parser.restart'));
        assert.ok(registeredCommands.includes('lark-parser.revealRange'));
        assert.strictEqual(
            registeredCommands.includes('lark-parser.removeBundledEnvironment'),
            false
        );
    });

    test('provides document symbols and formats via LSP when server is enabled', async () => {
        const samplePath = path.join(tmpDir, 'lsp_sample.lark');
        const rawSource = [
            '// Header comment',
            'start: NUMBER // first branch',
            '    | "hello" // second branch',
            'NUMBER: /[0-9]+/',
            ''
        ].join('\n');
        fs.writeFileSync(samplePath, rawSource, 'utf8');

        const doc = await vscode.workspace.openTextDocument(samplePath);
        await vscode.window.showTextDocument(doc);
        assert.strictEqual(doc.languageId, 'lark');

        const symbols = await pollUntil(
            () =>
                vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
                    'vscode.executeDocumentSymbolProvider',
                    doc.uri
                ),
            (res) => Array.isArray(res) && res.length >= 2
        );

        assert.ok(Array.isArray(symbols) && symbols.length >= 2);
        const ruleSymbol = symbols.find((s) => s.name === 'start');
        const termSymbol = symbols.find((s) => s.name === 'NUMBER');
        assert.strictEqual(ruleSymbol?.kind, vscode.SymbolKind.Method);
        assert.strictEqual(termSymbol?.kind, vscode.SymbolKind.Constant);

        if (ruleSymbol) {
            await vscode.commands.executeCommand(
                'lark-parser.revealRange',
                doc,
                ruleSymbol.selectionRange
            );
            assert.deepStrictEqual(
                vscode.window.activeTextEditor?.selection.start,
                ruleSymbol.selectionRange.start
            );
        }

        const edits = await pollUntil(
            () =>
                vscode.commands.executeCommand<vscode.TextEdit[]>(
                    'vscode.executeFormatDocumentProvider',
                    doc.uri,
                    { tabSize: 4, insertSpaces: true }
                ),
            (res) => Array.isArray(res) && res.length > 0
        );

        assert.ok(Array.isArray(edits) && edits.length > 0);
        const formattedText = applyTextEditsToString(doc.getText(), edits);
        assert.ok(formattedText.includes('# Header comment'));
        assert.ok(formattedText.includes('# first branch'));
        assert.ok(formattedText.includes('start: NUMBER'));

        const rangeEdits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
            'vscode.executeFormatRangeProvider',
            doc.uri,
            new vscode.Range(new vscode.Position(1, 0), new vscode.Position(2, 10)),
            { tabSize: 4, insertSpaces: true }
        );
        assert.ok(Array.isArray(rangeEdits) && rangeEdits.length > 0);
    });

    test('switches dynamically to fallback formatter when language server is disabled', async () => {
        await vscode.workspace
            .getConfiguration('lark')
            .update('server.enabled', false, vscode.ConfigurationTarget.Global);

        // Allow lifecycle queue to stop LSP client and activate fallback formatting provider
        await sleep(1500);

        const fallbackPath = path.join(tmpDir, 'fallback_sample.lark');
        const rawSource = '// Fallback header\nfirst_rule: "a"|"b"\nsecond: "c"\n';
        fs.writeFileSync(fallbackPath, rawSource, 'utf8');

        const doc = await vscode.workspace.openTextDocument(fallbackPath);
        await vscode.window.showTextDocument(doc);

        const edits = await pollUntil(
            () =>
                vscode.commands.executeCommand<vscode.TextEdit[]>(
                    'vscode.executeFormatDocumentProvider',
                    doc.uri,
                    { tabSize: 4, insertSpaces: true }
                ),
            (res) => Array.isArray(res) && res.length > 0,
            10000
        );

        assert.ok(Array.isArray(edits) && edits.length > 0);
        const formattedText = applyTextEditsToString(doc.getText(), edits);
        assert.ok(formattedText.includes('# Fallback header'));
        assert.ok(formattedText.includes('first_rule: "a"'));

        const rangeEdits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
            'vscode.executeFormatRangeProvider',
            doc.uri,
            new vscode.Range(new vscode.Position(1, 0), new vscode.Position(1, 18)),
            { tabSize: 4, insertSpaces: true }
        );
        assert.ok(Array.isArray(rangeEdits) && rangeEdits.length > 0);

        const invalidPath = path.join(tmpDir, 'invalid_sample.lark');
        fs.writeFileSync(invalidPath, 'broken syntax :::\n', 'utf8');
        const invalidDoc = await vscode.workspace.openTextDocument(invalidPath);
        await vscode.window.showTextDocument(invalidDoc);

        const invalidEdits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
            'vscode.executeFormatDocumentProvider',
            invalidDoc.uri,
            { tabSize: 4, insertSpaces: true }
        );
        assert.ok(!invalidEdits || invalidEdits.length === 0);
    });
});
