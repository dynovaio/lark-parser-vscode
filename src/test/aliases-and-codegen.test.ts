import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { ILarkAliasNode } from '../codegen/types';
import {
    handleStandaloneOnSave,
    runGeneratePythonStubsCommand,
    runGenerateStandaloneCommand
} from '../codegen/pythonCodegen';
import { LarkClient } from '../language-server';
import { LarkAliasProvider, LarkInlinedGroupItem } from '../providers/LarkAliasProvider';

function makeProducer(ruleName: string, sourceUri: string, isImported: boolean) {
    return {
        ruleName,
        alias: null,
        sourceUri,
        isImported,
        directive: null,
        modifiers: isImported ? [] : ['?'],
        inlining: isImported ? ('never' as const) : ('conditional' as const),
        range: { start: { line: 1, character: 0 }, end: { line: 1, character: 10 } },
        selectionRange: { start: { line: 1, character: 1 }, end: { line: 1, character: 5 } },
        expansionText: 'term',
        children: []
    };
}

suite('Aliases View, Python Codegen, and Standalone Exporter E2E', () => {
    let tmpDir: string;
    let grammarPath: string;
    let badLalrPath: string;

    setup(async () => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-e2e-codegen-'));
        grammarPath = path.join(tmpDir, 'expr.lark');
        badLalrPath = path.join(tmpDir, 'ambig.lark');
        fs.writeFileSync(grammarPath, 'start: expr\n?expr: term | expr "+" term -> add\n_sep: ","\nterm: NUMBER -> num\n%import common.NUMBER\n%import common.WS\n%ignore WS\n', 'utf8');
        fs.writeFileSync(badLalrPath, 'start: x | y\nx: "k"\ny: "k"\n', 'utf8');
        const ext = vscode.extensions.getExtension('dynova.vscode-lark-parser')!;
        if (!ext.isActive) {
            await ext.activate();
        }
    });

    teardown(async () => {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await vscode.commands.executeCommand('workbench.action.closeAllGroups');
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('populates LarkAliasProvider with emitted aliases, multiple branches, and inlined helpers', async () => {
        const doc = await vscode.workspace.openTextDocument(grammarPath);
        await vscode.window.showTextDocument(doc);
        const provider = new LarkAliasProvider(vscode.extensions.getExtension('dynova.vscode-lark-parser')!.extensionUri, doc);
        const nodes: ILarkAliasNode[] = [
            { name: 'add', kind: 'alias', isEmitted: true, inlining: 'never', hasMultipleProducers: false, arity: { min: 2, max: 2, isVariadic: false }, signatureHint: '(expr, term)', producers: [makeProducer('expr', doc.uri.toString(), false)] },
            { name: '_sep', kind: 'inlined_rule', isEmitted: false, inlining: 'always', hasMultipleProducers: false, arity: { min: 0, max: 0, isVariadic: false }, signatureHint: '()', producers: [] }
        ];
        provider.captureAliases(doc, nodes);
        const roots = (await provider.getChildren()) ?? [];
        const group = roots.find((r) => r instanceof LarkInlinedGroupItem) as LarkInlinedGroupItem;
        assert.strictEqual(((await provider.getChildren(group)) ?? []).length, 1);
        provider.captureAliases(doc, [{ ...nodes[0], name: 'expr', kind: 'rule', hasMultipleProducers: true, producers: [makeProducer('expr', doc.uri.toString(), false), makeProducer('ext', vscode.Uri.file(badLalrPath).toString(), true)] }]);
        const multi = (await provider.getChildren()) ?? [];
        assert.strictEqual(((await provider.getChildren(multi[0])) ?? []).length, 2);
        provider.clear();
        assert.strictEqual(((await provider.getChildren()) ?? []).length, 0);
        provider.dispose();
    });

    test('runs generatePythonStubs and generateStandalone commands with stubbed prompts', async () => {
        const doc = await vscode.workspace.openTextDocument(grammarPath);
        await vscode.window.showTextDocument(doc);
        const origQp = vscode.window.showQuickPick;
        const origIb = vscode.window.showInputBox;
        const origSd = vscode.window.showSaveDialog;
        const origInfo = vscode.window.showInformationMessage;
        try {
            (vscode.window as { showQuickPick: unknown }).showQuickPick = async (items: readonly vscode.QuickPickItem[]) => items[0];
            (vscode.window as { showInputBox: unknown }).showInputBox = async () => 'ExprTransformer';
            (vscode.window as { showInformationMessage: unknown }).showInformationMessage = async () => 'Open File';
            let pyEditor: vscode.TextEditor | undefined;
            const deadline = Date.now() + 15_000;
            while (!pyEditor && Date.now() < deadline) {
                pyEditor = await vscode.commands.executeCommand<vscode.TextEditor | undefined>('lark-parser.generatePythonStubs', doc.uri);
                if (!pyEditor) {
                    await new Promise((r) => setTimeout(r, 300));
                }
            }
            assert.ok(pyEditor && pyEditor.document.languageId === 'python');
            const outJson = path.join(tmpDir, 'expr_lalr.json');
            (vscode.window as { showQuickPick: unknown }).showQuickPick = async (items: readonly vscode.QuickPickItem[]) => items[2];
            (vscode.window as { showSaveDialog: unknown }).showSaveDialog = async () => vscode.Uri.file(outJson);
            assert.ok(await vscode.commands.executeCommand<vscode.Uri | undefined>('lark-parser.generateStandalone', doc.uri));
            assert.strictEqual((JSON.parse(fs.readFileSync(outJson, 'utf8')) as { format?: string }).format, 'lark-lalr-v1');
        } finally {
            vscode.window.showQuickPick = origQp;
            vscode.window.showInputBox = origIb;
            vscode.window.showSaveDialog = origSd;
            vscode.window.showInformationMessage = origInfo;
        }
    });

    test('covers codegen cancellations, string URI lookup, and LALR conflict error action', async () => {
        const doc = await vscode.workspace.openTextDocument(grammarPath);
        const origQp = vscode.window.showQuickPick;
        const origIb = vscode.window.showInputBox;
        const origSd = vscode.window.showSaveDialog;
        const origErr = vscode.window.showErrorMessage;
        const stubClient = {
            generatePythonStubs: async () => ({ uri: doc.uri.toString(), ok: false, error: 'stub err', style: 'transformer', className: 'X', nodeCount: 0, code: null }),
            generateStandalone: async () => ({ uri: doc.uri.toString(), ok: false, error: 'conflict', format: 'python', startRules: [], lexer: 'contextual', compressed: false, byteLength: 0, lineCount: 0, content: null })
        } as unknown as LarkClient;
        try {
            (vscode.window as { showErrorMessage: unknown }).showErrorMessage = async () => 'Show LALR(1) Conflict Graph';
            (vscode.window as { showQuickPick: unknown }).showQuickPick = async () => undefined;
            assert.strictEqual(await runGeneratePythonStubsCommand(stubClient, doc.uri.toString()), undefined);
            assert.strictEqual(await runGenerateStandaloneCommand('lark-parser', stubClient, doc.uri.toString()), undefined);
            (vscode.window as { showQuickPick: unknown }).showQuickPick = async (items: readonly vscode.QuickPickItem[]) => items[0];
            (vscode.window as { showInputBox: unknown }).showInputBox = async () => undefined;
            assert.strictEqual(await runGeneratePythonStubsCommand(stubClient, doc.uri), undefined);
            (vscode.window as { showInputBox: unknown }).showInputBox = async () => 'MyT';
            assert.strictEqual(await runGeneratePythonStubsCommand(stubClient, doc.uri), undefined);
            assert.strictEqual(await runGenerateStandaloneCommand('lark-parser', stubClient, doc.uri), undefined);
            (vscode.window as { showSaveDialog: unknown }).showSaveDialog = async () => undefined;
            const okClient = { generateStandalone: async () => ({ uri: doc.uri.toString(), ok: true, error: null, format: 'python', startRules: ['start'], lexer: 'contextual', compressed: false, byteLength: 1, lineCount: 1, content: 'x' }) } as unknown as LarkClient;
            assert.strictEqual(await runGenerateStandaloneCommand('lark-parser', okClient, doc.uri), undefined);
        } finally {
            vscode.window.showQuickPick = origQp;
            vscode.window.showInputBox = origIb;
            vscode.window.showSaveDialog = origSd;
            vscode.window.showErrorMessage = origErr;
        }
    });

    test('handles standaloneOnSave formats, traversal guard, and missing workspace folder', async () => {
        const doc = await vscode.workspace.openTextDocument(grammarPath);
        const origGetCfg = vscode.workspace.getConfiguration;
        const origGetFolder = vscode.workspace.getWorkspaceFolder;
        const okClient = {
            isRunning: () => true,
            generateStandalone: async () => ({ uri: doc.uri.toString(), ok: true, error: null, format: 'python' as const, startRules: ['start'], lexer: 'contextual', compressed: false, byteLength: 10, lineCount: 1, content: '# ok\n' })
        } as unknown as LarkClient;
        const makeCfg = (enabled: boolean, outputPath: string, fmt: string) => ({
            get: (k: string, d: unknown) => (k === 'codegen.standaloneOnSave' ? enabled : k === 'codegen.standaloneOutputPath' ? outputPath : k === 'codegen.standaloneFormat' ? fmt : k === 'analysis.startRules' ? ['start'] : d)
        });
        try {
            (vscode.workspace as { getWorkspaceFolder: unknown }).getWorkspaceFolder = () => ({ uri: vscode.Uri.file(tmpDir), name: 'tmp', index: 0 });
            (vscode.workspace as { getConfiguration: unknown }).getConfiguration = () => makeCfg(false, '', 'python');
            assert.strictEqual(await handleStandaloneOnSave(okClient, doc), false);
            (vscode.workspace as { getConfiguration: unknown }).getConfiguration = () => makeCfg(true, 'gen/out.py', 'python-compressed');
            assert.strictEqual(await handleStandaloneOnSave(okClient, doc), true);
            (vscode.workspace as { getConfiguration: unknown }).getConfiguration = () => makeCfg(true, 'gen/out.json', 'json');
            assert.strictEqual(await handleStandaloneOnSave(okClient, doc), true);
            (vscode.workspace as { getConfiguration: unknown }).getConfiguration = () => makeCfg(true, '../evil.py', 'python');
            assert.strictEqual(await handleStandaloneOnSave(okClient, doc), false);
            (vscode.workspace as { getWorkspaceFolder: unknown }).getWorkspaceFolder = () => undefined;
            assert.strictEqual(await handleStandaloneOnSave(okClient, doc), false);
        } finally {
            vscode.workspace.getConfiguration = origGetCfg;
            vscode.workspace.getWorkspaceFolder = origGetFolder;
        }
    });
});
