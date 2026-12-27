import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

interface IPanelHandle {
    refresh?: () => Promise<void>;
    runParse?: () => Promise<void>;
    handleMessage?: (msg: Record<string, unknown>) => Promise<void>;
    getLinkedInputUri?: () => vscode.Uri | undefined;
    getPanel: () => vscode.WebviewPanel;
}

suite('Visual Diagrams & Live Playground E2E', () => {
    let tmpDir: string;
    let grammarUri: vscode.Uri;
    const openedPanels: IPanelHandle[] = [];

    suiteSetup(async () => {
        const ext = vscode.extensions.getExtension('dynova.vscode-lark-parser');
        assert.ok(ext, 'Extension should be installed');
        await ext.activate();

        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-webview-e2e-'));
        const grammarPath = path.join(tmpDir, 'ambig.lark');
        fs.writeFileSync(
            grammarPath,
            [
                'start: expr',
                'expr: expr "+" expr -> add',
                '    | NUMBER        -> num',
                '%import common.NUMBER',
                '%import common.WS',
                '%ignore WS',
                ''
            ].join('\n'),
            'utf8'
        );
        grammarUri = vscode.Uri.file(grammarPath);
        const doc = await vscode.workspace.openTextDocument(grammarUri);
        await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
        // Allow language server to index the document.
        await new Promise((resolve) => setTimeout(resolve, 600));
    });

    suiteTeardown(async () => {
        for (const handle of openedPanels) {
            handle.getPanel().dispose();
        }
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await vscode.commands.executeCommand('workbench.action.closeAllGroups');
        if (tmpDir && fs.existsSync(tmpDir)) {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    test('Registers all diagram and playground commands', async () => {
        const commands = await vscode.commands.getCommands(true);
        for (const cmd of [
            'lark-parser.showRailroadRule',
            'lark-parser.showRailroadAll',
            'lark-parser.showDependencyGraph',
            'lark-parser.showLalrGraph',
            'lark-parser.openPlayground'
        ]) {
            assert.ok(commands.includes(cmd), `Expected command ${cmd} to be registered`);
        }
    });

    test('Opens Railroad Diagrams panel and exercises interactive messages', async () => {
        const single = await vscode.commands.executeCommand<IPanelHandle>(
            'lark-parser.showRailroadRule',
            grammarUri,
            'expr'
        );
        assert.ok(single, 'RailroadDiagramPanel should be returned');
        openedPanels.push(single);
        await single.handleMessage?.({ type: 'ready' });
        await single.handleMessage?.({ type: 'togglePin', pinned: true });
        await single.handleMessage?.({
            type: 'setOptions',
            includeTerminals: false,
            expandTemplates: false,
            includeImported: true
        });
        await single.handleMessage?.({ type: 'expandSymbol', symbol: 'expr' });
        await single.handleMessage?.({ type: 'navigateToRange', uri: grammarUri.toString(), line: 0, character: 0 });
        await single.handleMessage?.({ type: 'unknown' });

        const all = await vscode.commands.executeCommand<IPanelHandle>(
            'lark-parser.showRailroadAll',
            grammarUri
        );
        assert.ok(all, 'RailroadDiagramPanel (all) should be returned');
        await all.refresh?.();
    });

    test('Opens Dependency and LALR(1) Graph panels and exercises interactive messages', async () => {
        const dep = await vscode.commands.executeCommand<IPanelHandle>(
            'lark-parser.showDependencyGraph',
            grammarUri
        );
        assert.ok(dep, 'GraphPanel (dependency) should be returned');
        openedPanels.push(dep);
        await dep.handleMessage?.({ type: 'ready' });
        await dep.handleMessage?.({ type: 'setDepOptions', includeTerminals: false, includeImported: false });
        await dep.handleMessage?.({
            type: 'saveNodePosition',
            graphKey: `dependency:${grammarUri.toString()}`,
            nodeId: 'expr',
            x: 120,
            y: 80
        });
        await dep.handleMessage?.({ type: 'resetLayout' });
        await dep.handleMessage?.({ type: 'switchTab', tab: 'lalr' });
        await dep.handleMessage?.({ type: 'setRuleFilter', ruleFilter: 'expr' });
        await dep.handleMessage?.({ type: 'navigateToRange', uri: grammarUri.toString(), line: 1, character: 0 });
        await dep.handleMessage?.({ type: 'unknown' });

        const lalr = await vscode.commands.executeCommand<IPanelHandle>(
            'lark-parser.showLalrGraph',
            grammarUri
        );
        assert.ok(lalr, 'GraphPanel (lalr) should be returned');
        await lalr.refresh?.();
    });

    test('Opens Live Playground panel and exercises parsing, views, and saved cases', async () => {
        const pg = await vscode.commands.executeCommand<IPanelHandle>(
            'lark-parser.openPlayground',
            grammarUri,
            'start',
            '1 + 2'
        );
        assert.ok(pg, 'PlaygroundPanel should be returned');
        openedPanels.push(pg);
        await pg.handleMessage?.({ type: 'ready' });
        await pg.handleMessage?.({
            type: 'parse',
            inputText: '1 + 2 + 3',
            startRule: 'start',
            parser: 'earley',
            lexer: 'auto',
            ambiguity: 'explicit',
            keepAllTokens: false,
            maybePlaceholders: false
        });
        await pg.handleMessage?.({
            type: 'setViewOptions',
            layoutMode: 'cluster',
            orientation: 'horizontal',
            showAllAmbigBranches: true
        });
        await pg.handleMessage?.({ type: 'toggleCollapse', nodeId: 'n0' });
        await pg.handleMessage?.({ type: 'toggleCollapse', nodeId: 'n0' });
        await pg.handleMessage?.({ type: 'selectAmbigBranch', ambigId: 'n1', ambigIndex: 1 });

        const origShowInputBox = vscode.window.showInputBox;
        (vscode.window as unknown as { showInputBox: typeof vscode.window.showInputBox }).showInputBox = async () => 'Prompted add';
        try {
            await pg.handleMessage?.({ type: 'promptSaveCase' });
        } finally {
            (vscode.window as unknown as { showInputBox: typeof vscode.window.showInputBox }).showInputBox = origShowInputBox;
        }
        await pg.handleMessage?.({ type: 'saveCase', testCase: { id: 'e2e-c1', name: 'Ambig add' } });
        await pg.handleMessage?.({ type: 'runAllCases' });
        await pg.handleMessage?.({ type: 'deleteCase', testCaseId: 'e2e-c1' });
        await pg.handleMessage?.({ type: 'navigateToRange', uri: grammarUri.toString(), line: 0, character: 0 });
        await pg.handleMessage?.({ type: 'unknown' });
    });

    test('Links a native VS Code editor buffer, publishes diagnostics, syncs offsets, and unlinks cleanly', async () => {
        const pg = await vscode.commands.executeCommand<IPanelHandle>(
            'lark-parser.openPlayground',
            grammarUri,
            'start',
            '1 + *'
        );
        assert.ok(pg, 'PlaygroundPanel should be returned');
        if (!openedPanels.includes(pg)) {
            openedPanels.push(pg);
        }

        await pg.handleMessage?.({ type: 'openInputInEditor' });
        const linkedUri = pg.getLinkedInputUri?.();
        assert.ok(linkedUri, 'Expected a linked native input URI');

        const linkedDoc = await vscode.workspace.openTextDocument(linkedUri);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(linkedUri, new vscode.Range(0, 0, linkedDoc.lineCount, 0), '1 + 2');
        await vscode.workspace.applyEdit(edit);
        await pg.handleMessage?.({ type: 'parse', parser: 'lalr' });
        assert.strictEqual(
            linkedDoc.getText(),
            '1 + 2',
            'Switching parser options must not overwrite linked editor text'
        );

        await pg.handleMessage?.({
            type: 'parse',
            inputText: '1 + *',
            startRule: 'start',
            parser: 'lalr'
        });
        const diags = vscode.languages.getDiagnostics(linkedUri);
        assert.ok(diags.length > 0, 'Expected native parse error diagnostic on linked editor');

        await pg.handleMessage?.({ type: 'focusError' });
        await pg.handleMessage?.({ type: 'selectInputOffsets', startOffset: 0, endOffset: 3 });

        await pg.handleMessage?.({ type: 'unlinkInput' });
        assert.strictEqual(pg.getLinkedInputUri?.(), undefined, 'Linked URI should be cleared after unlink');
        assert.strictEqual(
            vscode.languages.getDiagnostics(linkedUri).length,
            0,
            'Diagnostics should be cleared after unlink'
        );
    });

    test('Emits Test Rule CodeLens when enabled by default', async () => {
        const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>(
            'vscode.executeCodeLensProvider',
            grammarUri
        );
        assert.ok(Array.isArray(lenses), 'CodeLens provider should return an array');
        const playgroundLenses = lenses.filter(
            (lens) => lens.command?.command === 'lark-parser.openPlayground'
        );
        assert.ok(
            playgroundLenses.length > 0,
            'Expected at least one ▶ Test Rule CodeLens in grammar file'
        );
    });
});
