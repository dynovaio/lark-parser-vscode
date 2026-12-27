import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { LarkAliasProvider, LarkInlinedGroupItem } from '../providers/LarkAliasProvider';
import { handleStandaloneOnSave } from '../codegen/pythonCodegen';
import { LarkClient } from '../language-server';
import { PythonEnvironment, PythonExtension, PythonInterpreter } from '../python';
import { extensionOutputChannel, extensionTraceOutputChannel } from '../logger';

suite('Aliases View, Python Codegen, and Standalone Exporter E2E', () => {
    let tmpDir: string;
    let grammarPath: string;
    let badLalrPath: string;

    setup(async () => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-e2e-codegen-'));
        grammarPath = path.join(tmpDir, 'expr.lark');
        badLalrPath = path.join(tmpDir, 'ambig.lark');

        fs.writeFileSync(
            grammarPath,
            [
                'start: expr',
                '?expr: term',
                '     | expr "+" term -> add',
                '_sep: ","',
                'term: NUMBER -> num',
                '%import common.NUMBER',
                '%import common.WS',
                '%ignore WS',
                ''
            ].join('\n'),
            'utf8'
        );

        fs.writeFileSync(
            badLalrPath,
            [
                'start: x | y',
                'x: "k"',
                'y: "k"',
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
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await vscode.commands.executeCommand('workbench.action.closeAllGroups');
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('populates LarkAliasProvider with emitted aliases and collapsed inlined helpers', async () => {
        const doc = await vscode.workspace.openTextDocument(grammarPath);
        await vscode.window.showTextDocument(doc);
        const provider = new LarkAliasProvider(
            vscode.extensions.getExtension('dynova.vscode-lark-parser')!.extensionUri,
            doc
        );
        provider.captureAliases(doc, [
            {
                name: 'add',
                kind: 'alias',
                isEmitted: true,
                inlining: 'never',
                hasMultipleProducers: false,
                arity: { min: 2, max: 2, isVariadic: false },
                signatureHint: '(expr, term)',
                producers: [
                    {
                        ruleName: 'expr',
                        alias: 'add',
                        sourceUri: doc.uri.toString(),
                        isImported: false,
                        directive: null,
                        modifiers: [],
                        inlining: 'never',
                        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 20 } },
                        selectionRange: { start: { line: 2, character: 7 }, end: { line: 2, character: 11 } },
                        expansionText: 'expr "+" term',
                        children: []
                    }
                ]
            },
            {
                name: '_sep',
                kind: 'inlined_rule',
                isEmitted: false,
                inlining: 'always',
                hasMultipleProducers: false,
                arity: { min: 0, max: 0, isVariadic: false },
                signatureHint: '()',
                producers: []
            }
        ]);

        const roots = (await provider.getChildren()) ?? [];
        assert.strictEqual(roots.length, 2);
        const group = roots.find((r) => r instanceof LarkInlinedGroupItem) as LarkInlinedGroupItem | undefined;
        assert.ok(group);
        assert.strictEqual(group.items.length, 1);
        provider.captureAliases(doc, [
            {
                name: 'expr',
                kind: 'rule',
                isEmitted: true,
                inlining: 'conditional',
                hasMultipleProducers: true,
                arity: { min: 1, max: 3, isVariadic: true },
                signatureHint: '(...items)',
                producers: [
                    {
                        ruleName: 'expr',
                        alias: null,
                        sourceUri: doc.uri.toString(),
                        isImported: false,
                        directive: null,
                        modifiers: ['?'],
                        inlining: 'conditional',
                        range: { start: { line: 1, character: 0 }, end: { line: 1, character: 10 } },
                        selectionRange: { start: { line: 1, character: 1 }, end: { line: 1, character: 5 } },
                        expansionText: 'term',
                        children: []
                    },
                    {
                        ruleName: 'ext_expr',
                        alias: null,
                        sourceUri: vscode.Uri.file(badLalrPath).toString(),
                        isImported: true,
                        directive: null,
                        modifiers: [],
                        inlining: 'never',
                        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 8 } },
                        selectionRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 8 } },
                        expansionText: '"a"',
                        children: []
                    }
                ]
            }
        ]);
        const multiRoots = (await provider.getChildren()) ?? [];
        assert.strictEqual(multiRoots.length, 1);
        const subChildren = (await provider.getChildren(multiRoots[0])) ?? [];
        assert.strictEqual(subChildren.length, 2);
        const groupKids = (await provider.getChildren(group)) ?? [];
        assert.strictEqual(groupKids.length, 1);
        provider.clear();
        assert.strictEqual(((await provider.getChildren()) ?? []).length, 0);
        provider.dispose();
    });

    test('runs generatePythonStubs and generateStandalone commands with stubbed prompts', async () => {
        const doc = await vscode.workspace.openTextDocument(grammarPath);
        await vscode.window.showTextDocument(doc);

        const origQuickPick = vscode.window.showQuickPick;
        const origInputBox = vscode.window.showInputBox;
        const origSaveDialog = vscode.window.showSaveDialog;

        try {
            // Stubs: transformer
            (vscode.window as { showQuickPick: unknown }).showQuickPick = async (
                items: readonly vscode.QuickPickItem[]
            ) => items[0];
            (vscode.window as { showInputBox: unknown }).showInputBox = async () => 'ExprTransformer';

            let pyEditor: vscode.TextEditor | undefined;
            for (let i = 0; i < 6 && !pyEditor; i++) {
                pyEditor = await vscode.commands.executeCommand<vscode.TextEditor | undefined>(
                    'lark-parser.generatePythonStubs',
                    doc.uri
                );
                if (!pyEditor) {
                    await new Promise((resolve) => setTimeout(resolve, 250));
                }
            }
            assert.ok(pyEditor);
            assert.strictEqual(pyEditor.document.languageId, 'python');
            assert.ok(pyEditor.document.getText().includes('ExprTransformer'));

            // Standalone: json
            const outJson = path.join(tmpDir, 'expr_lalr.json');
            (vscode.window as { showQuickPick: unknown }).showQuickPick = async (
                items: readonly vscode.QuickPickItem[]
            ) => items[2];
            (vscode.window as { showSaveDialog: unknown }).showSaveDialog = async () =>
                vscode.Uri.file(outJson);

            const savedUri = await vscode.commands.executeCommand<vscode.Uri | undefined>(
                'lark-parser.generateStandalone',
                doc.uri
            );
            if (savedUri) {
                assert.ok(fs.existsSync(outJson));
                const parsed = JSON.parse(fs.readFileSync(outJson, 'utf8')) as { format?: string };
                assert.strictEqual(parsed.format, 'lark-lalr-v1');
            }

            // handleStandaloneOnSave skips cleanly when disabled / outside workspace
            const ext = vscode.extensions.getExtension('dynova.vscode-lark-parser')!;
            const env = new PythonEnvironment(
                { extensionPath: ext.extensionPath } as vscode.ExtensionContext,
                new PythonInterpreter(new PythonExtension())
            );
            const dummyClient = new LarkClient(
                { extensionPath: ext.extensionPath } as vscode.ExtensionContext,
                env,
                {},
                extensionOutputChannel,
                extensionTraceOutputChannel
            );
            const origGetConfig = vscode.workspace.getConfiguration;
            const origGetFolder = vscode.workspace.getWorkspaceFolder;
            const fakeRunningClient = {
                isRunning: () => true,
                generateStandalone: async () => ({
                    uri: doc.uri.toString(),
                    ok: true,
                    error: null,
                    format: 'python' as const,
                    startRules: ['start'],
                    lexer: 'contextual',
                    compressed: false,
                    byteLength: 10,
                    lineCount: 1,
                    content: '# standalone\n'
                })
            } as unknown as LarkClient;
            try {
                (vscode.workspace as { getWorkspaceFolder: unknown }).getWorkspaceFolder = () => ({
                    uri: vscode.Uri.file(tmpDir),
                    name: 'tmp',
                    index: 0
                });
                const makeCfg = (outputPath: string, fmt: string) => ({
                    get: (key: string, def: unknown) => {
                        if (key === 'codegen.standaloneOnSave') {
                            return true;
                        }
                        if (key === 'codegen.standaloneOutputPath') {
                            return outputPath;
                        }
                        if (key === 'codegen.standaloneFormat') {
                            return fmt;
                        }
                        if (key === 'analysis.startRules') {
                            return ['start'];
                        }
                        return def;
                    }
                });
                (vscode.workspace as { getConfiguration: unknown }).getConfiguration = () =>
                    makeCfg('gen/out.py', 'python-compressed');
                const okSave = await handleStandaloneOnSave(fakeRunningClient, doc);
                assert.strictEqual(okSave, true);
                assert.ok(fs.existsSync(path.join(tmpDir, 'gen', 'out.py')));

                (vscode.workspace as { getConfiguration: unknown }).getConfiguration = () =>
                    makeCfg('../evil.py', 'json');
                const blockedSave = await handleStandaloneOnSave(fakeRunningClient, doc);
                assert.strictEqual(blockedSave, false);

                (vscode.workspace as { getWorkspaceFolder: unknown }).getWorkspaceFolder = () => undefined;
                assert.strictEqual(await handleStandaloneOnSave(fakeRunningClient, doc), false);
            } finally {
                vscode.workspace.getConfiguration = origGetConfig;
                vscode.workspace.getWorkspaceFolder = origGetFolder;
            }

            const badDoc = await vscode.workspace.openTextDocument(badLalrPath);
            const origShowError = vscode.window.showErrorMessage;
            try {
                (vscode.window as { showErrorMessage: unknown }).showErrorMessage = async () => undefined;
                (vscode.window as { showQuickPick: unknown }).showQuickPick = async (
                    items: readonly vscode.QuickPickItem[]
                ) => items[0];
                const badRes = await vscode.commands.executeCommand<vscode.Uri | undefined>(
                    'lark-parser.generateStandalone',
                    badDoc.uri
                );
                assert.strictEqual(badRes, undefined);
            } finally {
                vscode.window.showErrorMessage = origShowError;
            }

            const savedResult = await handleStandaloneOnSave(dummyClient, doc);
            assert.strictEqual(savedResult, false);
            dummyClient.dispose();
        } finally {
            vscode.window.showQuickPick = origQuickPick;
            vscode.window.showInputBox = origInputBox;
            vscode.window.showSaveDialog = origSaveDialog;
        }
    });
});
