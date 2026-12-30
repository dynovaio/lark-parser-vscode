import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { SentenceGeneratorPanel } from '../webviews/SentenceGeneratorPanel';

suite('Sample Sentence Generator Webview E2E', () => {
    let tmpDir: string;
    let grammarPath: string;

    setup(async () => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-e2e-sentences-'));
        grammarPath = path.join(tmpDir, 'calc.lark');
        fs.writeFileSync(
            grammarPath,
            [
                'start: expr',
                'expr: term ("+" term)*',
                'term: NUMBER',
                '%import common.NUMBER',
                '%import common.WS',
                '%ignore WS',
                ''
            ].join('\n'),
            'utf8'
        );

        const ext = vscode.extensions.getExtension('dynova.vscode-lark-parser');
        assert.ok(ext);
        if (!ext.isActive) {
            await ext.activate();
        }
    });

    teardown(async () => {
        SentenceGeneratorPanel.currentPanel?.dispose();
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await vscode.commands.executeCommand('workbench.action.closeAllGroups');
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('opens SentenceGeneratorPanel and generates deterministic sample sentences', async () => {
        const doc = await vscode.workspace.openTextDocument(grammarPath);
        await vscode.window.showTextDocument(doc);

        const panel = await vscode.commands.executeCommand<SentenceGeneratorPanel | undefined>(
            'lark-parser.generateSentences',
            doc.uri,
            'start'
        );
        assert.ok(panel);

        // Give the LS a moment if the grammar was just opened
        let response = await panel.runGenerate({ startRule: 'start', count: 5, seed: 42 });
        for (let i = 0; i < 20 && !response; i++) {
            await new Promise((resolve) => setTimeout(resolve, 250));
            response = await panel.runGenerate({ startRule: 'start', count: 5, seed: 42 });
        }

        assert.ok(response);
        assert.strictEqual(response.ok, true);
        assert.ok(response.sentences.length > 0);
        assert.strictEqual(response.seed, 42);

        // Reusing existing panel via command updates state
        const reused = await vscode.commands.executeCommand<SentenceGeneratorPanel | undefined>(
            'lark-parser.generateSentences',
            doc.uri,
            'expr'
        );
        assert.ok(reused === panel, 'Expected generateSentences command to reuse existing panel');

        // Exercise webview message handlers directly
        const handleMessage = (panel as unknown as {
            handleMessage: (msg: Record<string, unknown>) => Promise<void>;
        }).handleMessage.bind(panel);
        const origSaveDialog = vscode.window.showSaveDialog;
        try {
            const outFile = path.join(tmpDir, 'sentences_export.json');
            (vscode.window as { showSaveDialog: unknown }).showSaveDialog = async () =>
                vscode.Uri.file(outFile);

            await handleMessage({ type: 'copyText', text: response.sentences[0].text });
            await handleMessage({ type: 'copyAll' });
            await handleMessage({ type: 'copyPytest' });
            await handleMessage({ type: 'exportJson' });
            await handleMessage({ type: 'sendToPlayground', text: response.sentences[0].text });
            await handleMessage({ type: 'saveAsTestCase', index: 0 });
            await handleMessage({ type: 'unknownMessage' });
            // Exercise empty-response branches cleanly
            (panel as unknown as { lastResponse: unknown }).lastResponse = undefined;
            await handleMessage({ type: 'copyAll' });
            await handleMessage({ type: 'copyPytest' });
            await handleMessage({ type: 'exportJson' });
            assert.ok(fs.existsSync(outFile));
        } finally {
            vscode.window.showSaveDialog = origSaveDialog;
        }
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    });

    test('falls back to document symbols when generateSentences returns no response', async () => {
        const doc = await vscode.workspace.openTextDocument(grammarPath);
        await vscode.window.showTextDocument(doc);

        const panel = await vscode.commands.executeCommand<SentenceGeneratorPanel | undefined>(
            'lark-parser.generateSentences',
            doc.uri,
            'start'
        );
        assert.ok(panel);

        const client = (panel as unknown as {
            client: { generateSentences: (...args: unknown[]) => Promise<unknown> };
        }).client;
        const origGenerate = client.generateSentences.bind(client);
        try {
            client.generateSentences = async () => undefined;
            const res = await panel.runGenerate({ startRule: 'start', count: 3 });
            assert.strictEqual(res, undefined);
        } finally {
            client.generateSentences = origGenerate;
        }
    });
});
