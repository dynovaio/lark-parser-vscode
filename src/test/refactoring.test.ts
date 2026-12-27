import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { LarkClient } from '../language-server';
import {
    ILarkImprovementPayload,
    ImprovementDismissalStore,
    LarkImprovementItem,
    LarkImprovementProvider
} from '../providers/LarkImprovementProvider';
import {
    appendInteractiveCodeActions,
    applyRefactoringEdit,
    registerRefactoringCommands
} from '../refactoring';

function createMemoryContext(): vscode.ExtensionContext {
    const store = new Map<string, unknown>();
    return {
        extensionUri: vscode.Uri.file(os.tmpdir()),
        extensionPath: os.tmpdir(),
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

function createFakeClient(edit?: vscode.WorkspaceEdit): {
    client: LarkClient;
    calls: Array<{ action: string; options?: Record<string, unknown> }>;
    synced: () => number;
} {
    const calls: Array<{ action: string; options?: Record<string, unknown> }> = [];
    let syncCount = 0;
    const client = {
        getRefactoringEdits: async (
            _uri: string,
            action: string,
            _range: vscode.Range,
            options?: Record<string, unknown>
        ) => {
            calls.push({ action, options });
            return edit;
        },
        syncServerConfiguration: async () => {
            syncCount++;
        }
    } as unknown as LarkClient;
    return { client, calls, synced: () => syncCount };
}

function makeRange(sl: number, sc: number, el: number, ec: number): vscode.Range {
    return new vscode.Range(new vscode.Position(sl, sc), new vscode.Position(el, ec));
}

function makeImprovement(
    overrides: Partial<ILarkImprovementPayload> = {}
): ILarkImprovementPayload {
    return {
        id: 'imp-1',
        kind: 'extract-literal',
        title: 'Extract repeated literal "return"',
        description: 'Repeated literal',
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 8 } },
        ruleName: null,
        action: 'extract_terminal',
        actionArgs: { literal: '"return"', replaceAll: true },
        ...overrides
    };
}

function withWindowStubs<T>(
    stubs: {
        showInputBox?: () => Promise<string | undefined>;
        showQuickPick?: (items: readonly vscode.QuickPickItem[]) => Promise<vscode.QuickPickItem | undefined>;
        showSaveDialog?: () => Promise<vscode.Uri | undefined>;
    },
    fn: () => Promise<T>
): Promise<T> {
    const win = vscode.window as unknown as Record<string, unknown>;
    const origInput = vscode.window.showInputBox;
    const origPick = vscode.window.showQuickPick;
    const origSave = vscode.window.showSaveDialog;
    if (stubs.showInputBox) {
        win.showInputBox = stubs.showInputBox;
    }
    if (stubs.showQuickPick) {
        win.showQuickPick = stubs.showQuickPick;
    }
    if (stubs.showSaveDialog) {
        win.showSaveDialog = stubs.showSaveDialog;
    }
    return fn().finally(() => {
        win.showInputBox = origInput;
        win.showQuickPick = origPick;
        win.showSaveDialog = origSave;
    });
}

async function openTempLark(content: string): Promise<{
    dir: string;
    filePath: string;
    doc: vscode.TextDocument;
    editor: vscode.TextEditor;
}> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-refac-test-'));
    const filePath = path.join(dir, 'sample.lark');
    fs.writeFileSync(filePath, content, 'utf8');
    const doc = await vscode.workspace.openTextDocument(filePath);
    const editor = await vscode.window.showTextDocument(doc);
    return { dir, filePath, doc, editor };
}

function registerScopedCommands(
    prefix: string,
    client: LarkClient,
    provider: LarkImprovementProvider,
    store: ImprovementDismissalStore,
    onRefresh: () => Promise<void>
): vscode.Disposable[] {
    return registerRefactoringCommands(prefix, client, provider, store, onRefresh);
}

suite('Refactoring Commands Coverage Suite', () => {
    test('appendInteractiveCodeActions handles empty range, QuickFix filter, and Refactor filter', () => {
        const emptyRange = makeRange(0, 0, 0, 0);
        const nonEmpty = makeRange(0, 0, 0, 5);
        const existing = [new vscode.CodeAction('Existing', vscode.CodeActionKind.QuickFix)];

        assert.strictEqual(
            appendInteractiveCodeActions(emptyRange, { diagnostics: [], only: undefined, triggerKind: vscode.CodeActionTriggerKind.Invoke }, existing, 'lark-test').length,
            1
        );
        assert.strictEqual(
            appendInteractiveCodeActions(
                nonEmpty,
                { diagnostics: [], only: vscode.CodeActionKind.QuickFix, triggerKind: vscode.CodeActionTriggerKind.Invoke },
                existing,
                'lark-test'
            ).length,
            1
        );
        const expanded = appendInteractiveCodeActions(
            nonEmpty,
            { diagnostics: [], only: vscode.CodeActionKind.RefactorExtract, triggerKind: vscode.CodeActionTriggerKind.Invoke },
            undefined,
            'lark-test'
        );
        assert.strictEqual(expanded.length, 3);
        assert.ok(
            appendInteractiveCodeActions(
                nonEmpty,
                { diagnostics: [], only: undefined, triggerKind: vscode.CodeActionTriggerKind.Invoke },
                existing,
                'lark-test'
            ).length === 4
        );
    });

    test('handles interactive extractRule and extractTerminal prompts and cancellations', async () => {
        const { dir, doc, editor } = await openTempLark('start: "return"\n');
        const ctx = createMemoryContext();
        const store = new ImprovementDismissalStore(ctx);
        const provider = new LarkImprovementProvider(ctx.extensionUri, store, doc);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(doc.uri, makeRange(0, 7, 0, 15), 'KW_RETURN');
        const { client, calls } = createFakeClient(edit);
        const cmds = registerScopedCommands('lark-refac-1', client, provider, store, async () => {});

        try {
            editor.selection = new vscode.Selection(0, 0, 0, 0);
            assert.strictEqual(await vscode.commands.executeCommand('lark-refac-1.extractRule'), false);

            editor.selection = new vscode.Selection(0, 7, 0, 15);
            await withWindowStubs(
                { showInputBox: async () => undefined },
                async () => {
                    assert.strictEqual(
                        await vscode.commands.executeCommand('lark-refac-1.extractRule'),
                        false
                    );
                }
            );

            await withWindowStubs(
                {
                    showInputBox: async () => 'kw_ret',
                    showQuickPick: async () => undefined
                },
                async () => {
                    assert.strictEqual(
                        await vscode.commands.executeCommand('lark-refac-1.extractRule'),
                        false
                    );
                }
            );

            await withWindowStubs(
                {
                    showInputBox: async () => 'KW_RETURN',
                    showQuickPick: async (items) => (items as vscode.QuickPickItem[])[1]
                },
                async () => {
                    assert.strictEqual(
                        await vscode.commands.executeCommand('lark-refac-1.extractTerminal'),
                        true
                    );
                }
            );
            assert.strictEqual(calls[calls.length - 1]?.action, 'extract_terminal');
            assert.strictEqual(calls[calls.length - 1]?.options?.replaceAll, true);
        } finally {
            cmds.forEach((d) => d.dispose());
            provider.dispose();
            await vscode.commands.executeCommand('workbench.action.closeAllEditors');
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('handles extractToFile and convertToTemplate prompts, cancellations, and missing edits', async () => {
        const { dir, doc, editor } = await openTempLark('start: "a"\n');
        const ctx = createMemoryContext();
        const store = new ImprovementDismissalStore(ctx);
        const provider = new LarkImprovementProvider(ctx.extensionUri, store, doc);
        const targetUri = vscode.Uri.file(path.join(dir, 'extracted.lark'));
        const edit = new vscode.WorkspaceEdit();
        edit.replace(doc.uri, makeRange(0, 0, 0, 10), '%import .extracted\n');
        const { client } = createFakeClient(edit);
        const emptyClient = createFakeClient(undefined).client;
        const cmds = registerScopedCommands('lark-refac-2', client, provider, store, async () => {});
        const cmdsEmpty = registerScopedCommands('lark-refac-empty', emptyClient, provider, store, async () => {});

        try {
            editor.selection = new vscode.Selection(0, 0, 0, 5);
            await withWindowStubs({ showSaveDialog: async () => undefined }, async () => {
                assert.strictEqual(await vscode.commands.executeCommand('lark-refac-2.extractToFile'), false);
            });
            await withWindowStubs({ showSaveDialog: async () => targetUri }, async () => {
                assert.strictEqual(await vscode.commands.executeCommand('lark-refac-2.extractToFile'), true);
            });
            assert.strictEqual(
                await vscode.commands.executeCommand('lark-refac-empty.extractToFile', {
                    targetUri,
                    symbolNames: ['start']
                }),
                false
            );
            await withWindowStubs({ showInputBox: async () => undefined }, async () => {
                assert.strictEqual(
                    await vscode.commands.executeCommand('lark-refac-2.convertToTemplate'),
                    false
                );
            });
            await withWindowStubs({ showInputBox: async () => 'sep_tpl' }, async () => {
                assert.strictEqual(
                    await vscode.commands.executeCommand('lark-refac-2.convertToTemplate'),
                    true
                );
            });
            assert.strictEqual(
                await vscode.commands.executeCommand('lark-refac-2.convertToTemplate', {
                    templateName: 'sep_list',
                    ruleName: 'start'
                }),
                true
            );
            assert.strictEqual(
                await vscode.commands.executeCommand('lark-refac-empty.convertToTemplate', {
                    templateName: 'sep_list'
                }),
                false
            );
        } finally {
            cmds.forEach((d) => d.dispose());
            cmdsEmpty.forEach((d) => d.dispose());
            provider.dispose();
            await vscode.commands.executeCommand('workbench.action.closeAllEditors');
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('handles applyImprovement, dismissImprovement, resetDismissedImprovements, and preview apply', async () => {
        const { dir, doc } = await openTempLark('start: "return"\n');
        const ctx = createMemoryContext();
        const store = new ImprovementDismissalStore(ctx);
        const provider = new LarkImprovementProvider(ctx.extensionUri, store, doc);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(doc.uri, makeRange(0, 7, 0, 15), 'KW_RETURN');
        const { client, calls, synced } = createFakeClient(edit);
        const emptyClient = createFakeClient(undefined).client;
        const cmds = registerScopedCommands('lark-refac-3', client, provider, store, async () => {});
        const cmdsEmpty = registerScopedCommands('lark-refac-3e', emptyClient, provider, store, async () => {});

        try {
            assert.strictEqual(await vscode.commands.executeCommand('lark-refac-3.applyImprovement'), false);
            const termImp = makeImprovement();
            const item = new LarkImprovementItem(ctx.extensionUri, doc.uri.toString(), termImp);

            await withWindowStubs({ showInputBox: async () => undefined }, async () => {
                assert.strictEqual(
                    await vscode.commands.executeCommand('lark-refac-3.applyImprovement', item),
                    false
                );
            });
            await withWindowStubs({ showInputBox: async () => 'KW_RET' }, async () => {
                assert.strictEqual(
                    await vscode.commands.executeCommand('lark-refac-3.applyImprovement', item),
                    true
                );
            });
            assert.strictEqual(calls[calls.length - 1]?.options?.newName, 'KW_RET');

            const tplImp = makeImprovement({ id: 'imp-tpl', action: 'convert_to_template', actionArgs: {} });
            assert.strictEqual(
                await vscode.commands.executeCommand(
                    'lark-refac-3.applyImprovement',
                    doc.uri.toString(),
                    tplImp,
                    { newName: 'my_tpl', preview: false }
                ),
                true
            );
            assert.strictEqual(calls[calls.length - 1]?.options?.templateName, 'my_tpl');
            assert.strictEqual(
                await vscode.commands.executeCommand('lark-refac-3e.applyImprovement', doc.uri.toString(), tplImp),
                false
            );

            await vscode.commands.executeCommand('lark-refac-3.dismissImprovement');
            await vscode.commands.executeCommand('lark-refac-3.dismissImprovement', item);
            assert.strictEqual(store.isDismissed(doc.uri.toString(), 'imp-1'), true);
            await vscode.commands.executeCommand('lark-refac-3.resetDismissedImprovements');
            assert.strictEqual(store.isDismissed(doc.uri.toString(), 'imp-1'), false);
            assert.ok(synced() >= 2);
            assert.strictEqual(await applyRefactoringEdit(edit, { preview: false, label: 'test' }), true);
        } finally {
            cmds.forEach((d) => d.dispose());
            cmdsEmpty.forEach((d) => d.dispose());
            provider.dispose();
            await vscode.commands.executeCommand('workbench.action.closeAllEditors');
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
