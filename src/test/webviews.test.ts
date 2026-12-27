import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

interface IPanelHandle {
    refresh?: () => Promise<void>;
    runParse?: () => Promise<void>;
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

    test('Opens Railroad Diagrams panel for single rule and all rules', async () => {
        const single = await vscode.commands.executeCommand<IPanelHandle>(
            'lark-parser.showRailroadRule',
            grammarUri,
            'expr'
        );
        assert.ok(single, 'RailroadDiagramPanel should be returned');
        openedPanels.push(single);
        await single.refresh?.();

        const all = await vscode.commands.executeCommand<IPanelHandle>(
            'lark-parser.showRailroadAll',
            grammarUri
        );
        assert.ok(all, 'RailroadDiagramPanel (all) should be returned');
        await all.refresh?.();
    });

    test('Opens Dependency and LALR(1) Graph panels', async () => {
        const dep = await vscode.commands.executeCommand<IPanelHandle>(
            'lark-parser.showDependencyGraph',
            grammarUri
        );
        assert.ok(dep, 'GraphPanel (dependency) should be returned');
        openedPanels.push(dep);
        await dep.refresh?.();

        const lalr = await vscode.commands.executeCommand<IPanelHandle>(
            'lark-parser.showLalrGraph',
            grammarUri
        );
        assert.ok(lalr, 'GraphPanel (lalr) should be returned');
        await lalr.refresh?.();
    });

    test('Opens Live Playground panel and runs parse preview', async () => {
        const pg = await vscode.commands.executeCommand<IPanelHandle>(
            'lark-parser.openPlayground',
            grammarUri,
            'start'
        );
        assert.ok(pg, 'PlaygroundPanel should be returned');
        openedPanels.push(pg);
        await pg.runParse?.();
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
