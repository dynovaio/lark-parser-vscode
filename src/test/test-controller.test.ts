import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { LarkClient } from '../language-server';
import { LarkTestController } from '../testing/LarkTestController';
import { saveTestCases } from '../visualization/testCaseStore';
import type { ILarkParsePreviewResponse } from '../visualization/types';

suite('LarkTestController E2E', () => {
    let tmpDir: string;
    let grammarUri: vscode.Uri;

    suiteSetup(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-test-ctrl-'));
        const grammarPath = path.join(tmpDir, 'calc.lark');
        fs.writeFileSync(grammarPath, 'start: "a"\n', 'utf8');
        grammarUri = vscode.Uri.file(grammarPath);
        saveTestCases(tmpDir, grammarPath, [
            {
                id: 'tc-pass',
                name: 'Valid input',
                startRule: 'start',
                parser: 'earley',
                lexer: 'auto',
                ambiguity: 'resolve',
                keepAllTokens: false,
                maybePlaceholders: false,
                input: 'a',
                expectedOk: true
            },
            {
                id: 'tc-fail',
                name: 'Unexpected token',
                startRule: 'start',
                parser: 'lalr',
                lexer: 'auto',
                ambiguity: 'resolve',
                keepAllTokens: false,
                maybePlaceholders: false,
                input: 'b',
                expectedOk: true
            }
        ]);
    });

    suiteTeardown(() => {
        if (tmpDir && fs.existsSync(tmpDir)) {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    test('Registers test controller commands', async () => {
        const commands = await vscode.commands.getCommands(true);
        assert.ok(commands.includes('lark-parser.openTestCaseInPlayground'));
        assert.ok(commands.includes('lark-parser.deleteTestCase'));
    });

    test('Populates grammar suite, executes cases, and deletes a case', async () => {
        const fakeClient = {
            getParsePreview: async (_uri: string, req: { inputText: string }): Promise<ILarkParsePreviewResponse> =>
                req.inputText === 'a'
                    ? {
                          ok: true,
                          uri: grammarUri.toString(),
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
                      }
                    : {
                          ok: false,
                          uri: grammarUri.toString(),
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
                          error: {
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
                      }
        } as unknown as LarkClient;

        const ctrl = new LarkTestController(vscode.Uri.file(tmpDir), fakeClient, 'lark-parser-tests-e2e');
        try {
            const origFolders = vscode.workspace.workspaceFolders;
            const origGetFolder = vscode.workspace.getWorkspaceFolder;
            Object.defineProperty(vscode.workspace, 'getWorkspaceFolder', {
                value: () => ({ uri: vscode.Uri.file(tmpDir), name: 'tmp', index: 0 }),
                configurable: true
            });
            try {
                ctrl.refreshGrammar(grammarUri);
                const passItem = ctrl.getCaseItem(grammarUri, 'tc-pass');
                const failItem = ctrl.getCaseItem(grammarUri, 'tc-fail');
                assert.ok(passItem, 'Expected tc-pass item');
                assert.ok(failItem, 'Expected tc-fail item');

                const cts = new vscode.CancellationTokenSource();
                await ctrl.runTests(new vscode.TestRunRequest([passItem, failItem]), cts.token);
                cts.dispose();

                assert.strictEqual(ctrl.deleteCaseItem(failItem), true);
                assert.strictEqual(ctrl.getCaseItem(grammarUri, 'tc-fail'), undefined);
            } finally {
                Object.defineProperty(vscode.workspace, 'getWorkspaceFolder', {
                    value: origGetFolder,
                    configurable: true
                });
                void origFolders;
            }
        } finally {
            ctrl.dispose();
        }
    });
});
