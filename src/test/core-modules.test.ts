import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import {
    registerOpenImportedGrammarCommand,
    registerRestartCommand,
    registerRevealRangeCommand,
    registerShowLogsCommand,
    registerShowReferencesCommand,
    toVsCodePosition,
    toVsCodeRange,
    toVsCodeUri
} from '../commands';
import { LarkClient } from '../language-server';
import {
    extensionLogger,
    extensionOutputChannel,
    extensionTraceOutputChannel
} from '../logger';
import { LarkFallbackFormattingProvider } from '../providers/LarkFallbackFormattingProvider';
import { LarkImportProvider } from '../providers/LarkImportProvider';
import {
    ImprovementDismissalStore,
    LarkImprovementProvider
} from '../providers/LarkImprovementProvider';
import { LarkRuleProvider } from '../providers/LarkRuleProvider';
import { PythonEnvironment } from '../python';
import { getWorkspaceRoot, isVirtualWorkspace } from '../workspace';

function createMemoryContext(extensionPath: string): vscode.ExtensionContext {
    const store = new Map<string, unknown>();
    return {
        extensionUri: vscode.Uri.file(extensionPath),
        extensionPath,
        workspaceState: {
            get: <T>(key: string, defaultValue?: T): T =>
                (store.has(key) ? store.get(key) : defaultValue) as T,
            update: async (key: string, value: unknown): Promise<void> => {
                store.set(key, value);
            },
            keys: () => [...store.keys()]
        }
    } as unknown as vscode.ExtensionContext;
}

suite('Core Modules Coverage Suite', () => {
    test('logger emits debug, log, warn, and error messages cleanly', () => {
        extensionLogger.debug('debug message');
        extensionLogger.log('info message');
        extensionLogger.warn('warn message');
        extensionLogger.error('error message');
        assert.ok(true);
    });

    test('workspace helpers handle 0, 1, multiple folders, and virtual schemes', async () => {
        const tmpA = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-ws-long-name-'));
        const tmpB = path.join(tmpA, 's');
        const origFolders = Object.getOwnPropertyDescriptor(vscode.workspace, 'workspaceFolders');
        try {
            fs.mkdirSync(tmpB, { recursive: true });
            Object.defineProperty(vscode.workspace, 'workspaceFolders', {
                configurable: true,
                get: () => []
            });
            const emptyRoot = await getWorkspaceRoot();
            assert.ok(emptyRoot.uri.fsPath.length > 0);
            assert.strictEqual(isVirtualWorkspace(), false);

            Object.defineProperty(vscode.workspace, 'workspaceFolders', {
                configurable: true,
                get: () => [{ uri: vscode.Uri.file(tmpB), name: 'b', index: 0 }]
            });
            assert.strictEqual((await getWorkspaceRoot()).uri.fsPath, tmpB);

            Object.defineProperty(vscode.workspace, 'workspaceFolders', {
                configurable: true,
                get: () => [
                    { uri: vscode.Uri.file(path.join(tmpA, 'missing')), name: 'm', index: 0 },
                    { uri: vscode.Uri.file(tmpB), name: 'b', index: 1 },
                    { uri: vscode.Uri.file(tmpA), name: 'a', index: 2 }
                ]
            });
            assert.strictEqual((await getWorkspaceRoot()).uri.fsPath, tmpA);

            Object.defineProperty(vscode.workspace, 'workspaceFolders', {
                configurable: true,
                get: () => [{ uri: vscode.Uri.parse('vscode-vfs://github/org/repo'), name: 'v', index: 0 }]
            });
            assert.strictEqual(isVirtualWorkspace(), true);
        } finally {
            if (origFolders) {
                Object.defineProperty(vscode.workspace, 'workspaceFolders', origFolders);
            }
            fs.rmSync(tmpA, { recursive: true, force: true });
        }
    });

    test('commands helpers and handlers cover edge cases and error branches', async () => {
        const pos = new vscode.Position(1, 2);
        const rng = new vscode.Range(pos, new vscode.Position(1, 5));
        const uri = vscode.Uri.file('/tmp/x.lark');
        assert.strictEqual(toVsCodePosition(pos), pos);
        assert.strictEqual(toVsCodeRange(rng), rng);
        assert.strictEqual(toVsCodeUri(uri), uri);
        assert.strictEqual(toVsCodeUri('file:///tmp/x.lark').scheme, 'file');
        assert.strictEqual(toVsCodeUri('/tmp/x.lark').fsPath, '/tmp/x.lark');

        const disps = [
            registerShowLogsCommand('lark-cmd-t'),
            registerRestartCommand('lark-cmd-t', 'Lark Test', async () => true),
            registerRestartCommand('lark-cmd-t-fail', 'Lark Test', async () => false),
            registerRevealRangeCommand('lark-cmd-t'),
            registerShowReferencesCommand('lark-cmd-t'),
            registerOpenImportedGrammarCommand('lark-cmd-t')
        ];
        try {
            await vscode.commands.executeCommand('lark-cmd-t.showLogs');
            await vscode.commands.executeCommand('lark-cmd-t.revealRange');
            await vscode.commands.executeCommand('lark-cmd-t.showReferences');
            await vscode.commands.executeCommand('lark-cmd-t.openImportedGrammar');
            await vscode.commands.executeCommand(
                'lark-cmd-t.openImportedGrammar',
                '/nonexistent-dir-xyz/missing.lark'
            );
            await vscode.commands.executeCommand(
                'lark-cmd-t.showReferences',
                uri,
                pos,
                [new vscode.Location(uri, rng)]
            );
            await vscode.commands.executeCommand('lark-cmd-t.restart');
            await vscode.commands.executeCommand('lark-cmd-t-fail.restart');
            await vscode.workspace
                .getConfiguration('lark')
                .update('server.enabled', false, vscode.ConfigurationTarget.Global);
            await vscode.commands.executeCommand('lark-cmd-t.restart');
        } finally {
            await vscode.commands.executeCommand('workbench.action.closePanel');
            await vscode.workspace
                .getConfiguration('lark')
                .update('server.enabled', undefined, vscode.ConfigurationTarget.Global);
            disps.forEach((d) => d.dispose());
        }
    });

    test('LarkClient covers stopped, disabled, non-bundled, and error branches', async () => {
        const ctx = createMemoryContext(os.tmpdir());
        const env = {
            getInterpreterPath: async () => 'python3',
            shouldUseBundledPackages: async () => false
        } as unknown as PythonEnvironment;
        const client = new LarkClient(
            ctx,
            env,
            {},
            extensionOutputChannel,
            extensionTraceOutputChannel
        );

        try {
            assert.strictEqual(await client.getLanguageClient(), undefined);
            assert.deepStrictEqual(await client.getServerArguments(), ['-m', 'lark_parser_language_server']);
            assert.deepStrictEqual(await client.getDocumentImports('file:///a.lark'), []);
            assert.deepStrictEqual(await client.getDocumentImprovements('file:///a.lark'), []);
            assert.strictEqual(
                await client.getRefactoringEdits(
                    'file:///a.lark',
                    'extract_rule',
                    { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }
                ),
                undefined
            );
            assert.strictEqual(await client.getRailroadModel('file:///a.lark'), undefined);
            assert.strictEqual(await client.getDependencyGraph('file:///a.lark'), undefined);
            assert.strictEqual(await client.getLalrStateGraph('file:///a.lark'), undefined);
            assert.strictEqual(await client.getParsePreview('file:///a.lark', { inputText: 'a' }), undefined);

            const fakeRunningClient = {
                state: 2, // State.Running
                sendRequest: async () => {
                    throw new Error('RPC boom');
                }
            };
            (client as unknown as { client: typeof fakeRunningClient }).client = fakeRunningClient;
            assert.strictEqual(await client.getRailroadModel('file:///a.lark'), undefined);
            assert.strictEqual(await client.getDependencyGraph('file:///a.lark'), undefined);
            assert.strictEqual(await client.getLalrStateGraph('file:///a.lark'), undefined);
            assert.strictEqual(await client.getParsePreview('file:///a.lark', { inputText: 'a' }), undefined);
            (client as unknown as { client: undefined }).client = undefined;

            await client.syncServerConfiguration();
            await client.start();
            await client.stop();
        } finally {
            client.dispose();
        }
    });

    test('providers cover getTreeItem, getChildren, clearChildren, refilter, and reset all', async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-prov-cov-'));
        const filePath = path.join(tmpDir, 'p.lark');
        const pyPath = path.join(tmpDir, 'p.py');
        fs.writeFileSync(filePath, 'start: "a"\n', 'utf8');
        fs.writeFileSync(pyPath, 'x = 1\n', 'utf8');
        const larkDocRaw = await vscode.workspace.openTextDocument(filePath);
        const pyDoc = await vscode.workspace.openTextDocument(pyPath);
        const larkEditor = await vscode.window.showTextDocument(larkDocRaw, {
            viewColumn: vscode.ViewColumn.One,
            preview: false,
            preserveFocus: false
        });
        const larkDoc = larkEditor.document;
        const ctx = createMemoryContext(tmpDir);
        assert.strictEqual(
            larkDoc.languageId,
            'lark',
            `Expected larkDoc.languageId to be lark, got ${larkDoc.languageId}`
        );
        assert.strictEqual(
            vscode.window.activeTextEditor?.document.uri.toString(),
            larkDoc.uri.toString(),
            `Expected activeTextEditor to match larkDoc`
        );

        const ruleProv = new LarkRuleProvider(ctx.extensionUri, larkDoc);
        const importProv = new LarkImportProvider(ctx.extensionUri, larkDoc);
        const store = new ImprovementDismissalStore(ctx);
        const impProv = new LarkImprovementProvider(ctx.extensionUri, store, larkDoc);

        try {
            assert.deepStrictEqual(ruleProv.getChildren(), []);
            assert.deepStrictEqual(ruleProv.getChildren(new vscode.TreeItem('x') as never), []);
            ruleProv.clearChildren(pyDoc);
            ruleProv.clearChildren(undefined);

            importProv.captureImports(larkDoc, [
                {
                    path: '.missing',
                    resolvedUri: null,
                    isStdlib: false,
                    isRelative: true,
                    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
                    symbols: [
                        {
                            name: 'foo',
                            alias: 'bar',
                            kind: 'rule',
                            selectionRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } },
                            targetUri: null,
                            targetRange: null
                        }
                    ]
                }
            ]);
            const modules = (await importProv.getChildren()) as vscode.TreeItem[];
            assert.strictEqual(modules.length, 1);
            assert.strictEqual(importProv.getTreeItem(modules[0] as never), modules[0]);
            const syms = (await importProv.getChildren(modules[0] as never)) as vscode.TreeItem[];
            assert.strictEqual(syms.length, 1);
            assert.deepStrictEqual(importProv.getChildren(syms[0] as never), []);
            importProv.clearChildren(pyDoc);

            impProv.refilter();
            impProv.captureImprovements(larkDoc, [
                {
                    id: 'i1',
                    kind: 'left-factor',
                    title: 'Left-factor',
                    description: 'desc',
                    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
                    ruleName: 'start',
                    action: 'left_factor',
                    actionArgs: {}
                }
            ]);
            const items = (await impProv.getChildren()) as vscode.TreeItem[];
            assert.strictEqual(items.length, 1);
            assert.strictEqual(impProv.getTreeItem(items[0] as never), items[0]);
            assert.deepStrictEqual(impProv.getChildren(items[0] as never), []);
            assert.strictEqual(impProv.getActiveDocumentUri(), larkDoc.uri.toString());
            await store.dismiss(larkDoc.uri.toString(), 'i1');
            impProv.refilter();
            assert.deepStrictEqual(impProv.getChildren(), []);
            await store.reset();
            impProv.refilter();
            assert.strictEqual(((await impProv.getChildren()) as unknown[]).length, 1);
        } finally {
            ruleProv.dispose();
            importProv.dispose();
            impProv.dispose();
            await vscode.commands.executeCommand('workbench.action.closeAllEditors');
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    test('LarkFallbackFormattingProvider handles cancel, empty doc, untitled doc, and errors', async () => {
        const ctx = createMemoryContext(os.tmpdir());
        const env = {
            getInterpreterPath: async () => 'python3',
            shouldUseBundledPackages: async () => true
        } as unknown as PythonEnvironment;
        const provider = new LarkFallbackFormattingProvider(ctx, env);
        const cts = new vscode.CancellationTokenSource();
        cts.cancel();

        const untitled = await vscode.workspace.openTextDocument({ language: 'lark', content: 'start: "a"\n' });
        assert.deepStrictEqual(
            await provider.provideDocumentFormattingEdits(untitled, { tabSize: 4, insertSpaces: true }, cts.token),
            []
        );

        const activeCts = new vscode.CancellationTokenSource();
        const empty = await vscode.workspace.openTextDocument({ language: 'lark', content: '' });
        assert.deepStrictEqual(
            await provider.provideDocumentFormattingEdits(empty, { tabSize: 4, insertSpaces: true }, activeCts.token),
            []
        );

        const badEnv = {
            getInterpreterPath: async () => {
                throw new Error('no python');
            },
            shouldUseBundledPackages: async () => true
        } as unknown as PythonEnvironment;
        const badProvider = new LarkFallbackFormattingProvider(ctx, badEnv);
        assert.deepStrictEqual(
            await badProvider.provideDocumentFormattingEdits(
                untitled,
                { tabSize: 4, insertSpaces: true, insertFinalNewline: false } as vscode.FormattingOptions,
                activeCts.token
            ),
            []
        );
        cts.dispose();
        activeCts.dispose();
    });
});
