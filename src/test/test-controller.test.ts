import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { LarkClient } from '../language-server';
import { LarkTestController } from '../testing/LarkTestController';
import { saveTestCases } from '../visualization/testCaseStore';
import type { ILarkParsePreviewResponse } from '../visualization/types';

function okResponse(uri: string): ILarkParsePreviewResponse {
    return {
        ok: true,
        uri,
        startRule: 'start',
        availableStartRules: ['start'],
        parser: 'earley',
        lexer: 'auto',
        ambiguity: 'resolve',
        cacheHit: false,
        warnings: [],
        tokens: [],
        parseTree: null,
        prettyText: 'start',
        treeTruncated: false,
        error: null
    };
}

function failResponse(uri: string, withError: boolean): ILarkParsePreviewResponse {
    return {
        ok: false,
        uri,
        startRule: 'start',
        availableStartRules: ['start'],
        parser: 'lalr',
        lexer: 'auto',
        ambiguity: 'resolve',
        cacheHit: false,
        warnings: [],
        tokens: [],
        parseTree: null,
        prettyText: null,
        treeTruncated: false,
        error: withError
            ? {
                  kind: 'unexpected_token',
                  message: "Unexpected 'b'",
                  line: 0,
                  character: 0,
                  offset: 0,
                  length: 1,
                  expected: ['"a"'],
                  unexpected: 'b',
                  context: 'b'
              }
            : null
    };
}

suite('LarkTestController E2E', () => {
    let tmpDir: string;
    let grammarUri: vscode.Uri;
    let coldGrammarUri: vscode.Uri;

    suiteSetup(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-test-ctrl-'));
        const grammarPath = path.join(tmpDir, 'calc.lark');
        const coldPath = path.join(tmpDir, 'cold.lark');
        fs.writeFileSync(grammarPath, 'start: "a"\n', 'utf8');
        fs.writeFileSync(coldPath, 'start: "z"\n', 'utf8');
        grammarUri = vscode.Uri.file(grammarPath);
        coldGrammarUri = vscode.Uri.file(coldPath);
        saveTestCases(tmpDir, grammarPath, [
            { id: 'tc-pass', name: 'Valid input', startRule: 'start', parser: 'earley', lexer: 'auto', ambiguity: 'resolve', keepAllTokens: false, maybePlaceholders: false, input: 'a', expectedOk: true },
            { id: 'tc-fail', name: 'Unexpected token', startRule: 'start', parser: 'lalr', lexer: 'auto', ambiguity: 'resolve', keepAllTokens: false, maybePlaceholders: false, input: 'b', expectedOk: true },
            { id: 'tc-unexpected-pass', name: 'Expected error passed', startRule: 'start', parser: 'earley', lexer: 'auto', ambiguity: 'resolve', keepAllTokens: false, maybePlaceholders: false, input: 'a', expectedOk: false },
            { id: 'tc-no-resp', name: 'No response', startRule: 'start', parser: 'earley', lexer: 'auto', ambiguity: 'resolve', keepAllTokens: false, maybePlaceholders: false, input: 'none', expectedOk: true },
            { id: 'tc-no-err', name: 'Fail without error obj', startRule: 'start', parser: 'earley', lexer: 'auto', ambiguity: 'resolve', keepAllTokens: false, maybePlaceholders: false, input: 'noerr', expectedOk: true }
        ]);
        saveTestCases(tmpDir, coldPath, [
            { id: 'tc-cold', name: 'Cold didOpen retry', startRule: 'start', parser: 'earley', lexer: 'auto', ambiguity: 'resolve', keepAllTokens: false, maybePlaceholders: false, input: 'retry', expectedOk: true }
        ]);
    });

    suiteTeardown(async () => {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await vscode.commands.executeCommand('workbench.action.closeAllGroups');
        if (tmpDir && fs.existsSync(tmpDir)) {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    test('Registers test controller commands', async () => {
        const commands = await vscode.commands.getCommands(true);
        assert.ok(commands.includes('lark-parser.openTestCaseInPlayground'));
        assert.ok(commands.includes('lark-parser.deleteTestCase'));
    });

    test('Covers include/exclude, didOpen retry race, cancellation race, failure modes, and empty suite pruning', async () => {
        let retryCount = 0;
        const fakeClient = {
            getParsePreview: async (uri: string, req: { inputText: string }): Promise<ILarkParsePreviewResponse | undefined> => {
                if (req.inputText === 'retry') {
                    retryCount++;
                    return retryCount < 3 ? undefined : okResponse(uri);
                }
                if (req.inputText === 'none') {
                    return undefined;
                }
                if (req.inputText === 'noerr') {
                    return failResponse(uri, false);
                }
                return req.inputText === 'a' ? okResponse(uri) : failResponse(uri, true);
            }
        } as unknown as LarkClient;

        const ctrl = new LarkTestController(vscode.Uri.file(tmpDir), fakeClient, 'lark-parser-tests-e2e');
        const origGetFolder = vscode.workspace.getWorkspaceFolder;
        Object.defineProperty(vscode.workspace, 'getWorkspaceFolder', {
            value: () => ({ uri: vscode.Uri.file(tmpDir), name: 'tmp', index: 0 }),
            configurable: true
        });
        try {
            assert.strictEqual(ctrl.openInPlayground(undefined), undefined);
            assert.strictEqual(ctrl.deleteCaseItem(undefined), false);

            ctrl.refreshGrammar(grammarUri);
            ctrl.refreshGrammar(coldGrammarUri);
            const suiteItem = ctrl.controller.items.get(`grammar:${grammarUri.toString()}`)!;
            const passItem = ctrl.getCaseItem(grammarUri, 'tc-pass')!;
            const failItem = ctrl.getCaseItem(grammarUri, 'tc-fail')!;
            const unexpPass = ctrl.getCaseItem(grammarUri, 'tc-unexpected-pass')!;
            const noResp = ctrl.getCaseItem(grammarUri, 'tc-no-resp')!;
            const noErr = ctrl.getCaseItem(grammarUri, 'tc-no-err')!;
            const coldItem = ctrl.getCaseItem(coldGrammarUri, 'tc-cold')!;

            // Include suite with exclude on one child + all failure variants
            const cts = new vscode.CancellationTokenSource();
            await ctrl.runTests(new vscode.TestRunRequest([suiteItem], [failItem]), cts.token);
            cts.dispose();

            // Cold didOpen retry race condition
            const retryCts = new vscode.CancellationTokenSource();
            await ctrl.runTests(new vscode.TestRunRequest([coldItem]), retryCts.token);
            retryCts.dispose();
            assert.ok(retryCount >= 3, 'Expected waitForPreview to retry until didOpen completed');

            // Cancellation race: cancel before executing queued items
            const cancelCts = new vscode.CancellationTokenSource();
            cancelCts.cancel();
            await ctrl.runTests(new vscode.TestRunRequest([passItem, unexpPass, noResp, noErr]), cancelCts.token);
            cancelCts.dispose();

            // Full run without include filter
            const fullCts = new vscode.CancellationTokenSource();
            await ctrl.runTests(new vscode.TestRunRequest(), fullCts.token);
            fullCts.dispose();

            // debugCaseItem handles undefined and forwards valid test case to startDebugging
            assert.strictEqual(await ctrl.debugCaseItem(undefined), false);
            const origStartDbg = vscode.debug.startDebugging;
            try {
                (vscode.debug as { startDebugging: unknown }).startDebugging = async () => true;
                assert.strictEqual(await ctrl.debugCaseItem(passItem), true);
            } finally {
                vscode.debug.startDebugging = origStartDbg;
            }

            // Prune cold suite by deleting its sole remaining case
            assert.strictEqual(ctrl.deleteCaseItem(coldItem), true);
            assert.strictEqual(ctrl.controller.items.get(`grammar:${coldGrammarUri.toString()}`), undefined);

            // refreshAll prunes stale suites when no workspace folder matches
            await ctrl.refreshAll();
            assert.strictEqual(ctrl.controller.items.size, 0);
        } finally {
            Object.defineProperty(vscode.workspace, 'getWorkspaceFolder', {
                value: origGetFolder,
                configurable: true
            });
            ctrl.dispose();
        }
    });
});
