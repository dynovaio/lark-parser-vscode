import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { LarkRule } from '../providers/LarkRuleProvider';
import { detectSymbolAtCursor, navigateToLarkLocation, saveExportedContent } from '../webviews/panelHelpers';
import { PlaygroundInputLink } from '../webviews/PlaygroundInputLink';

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
    let sampleInputUri: vscode.Uri;
    const openedPanels: IPanelHandle[] = [];

    suiteSetup(async () => {
        const ext = vscode.extensions.getExtension('dynova.vscode-lark-parser');
        assert.ok(ext, 'Extension should be installed');
        await ext.activate();

        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-webview-e2e-'));
        const grammarPath = path.join(tmpDir, 'ambig.lark');
        const inputPath = path.join(tmpDir, 'sample.txt');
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
        fs.writeFileSync(inputPath, '1 + 2\n', 'utf8');
        grammarUri = vscode.Uri.file(grammarPath);
        sampleInputUri = vscode.Uri.file(inputPath);
        const doc = await vscode.workspace.openTextDocument(grammarUri);
        await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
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

    test('Opens Railroad Diagrams panel, exercises messages, and exports SVG/HTML', async () => {
        const ruleArg = new LarkRule(vscode.Uri.file(tmpDir), 'expr', vscode.TreeItemCollapsibleState.None);
        const single = await vscode.commands.executeCommand<IPanelHandle>(
            'lark-parser.showRailroadRule',
            ruleArg
        );
        assert.ok(single, 'RailroadDiagramPanel should be returned');
        openedPanels.push(single);
        await single.handleMessage?.({ type: 'ready' });
        await single.handleMessage?.({ type: 'togglePin', pinned: true });
        await single.handleMessage?.({ type: 'togglePin', pinned: false });
        await single.handleMessage?.({ type: 'setOptions', includeTerminals: false, expandTemplates: false, includeImported: true });
        await single.handleMessage?.({ type: 'expandSymbol', symbol: 'expr' });
        await single.handleMessage?.({ type: 'expandSymbol', symbol: 'nonexistent_symbol_xyz' });
        await single.handleMessage?.({ type: 'navigateToRange', uri: grammarUri.toString(), line: 0, character: 0 });
        await single.handleMessage?.({ type: 'unknown' });

        const origSave = vscode.window.showSaveDialog;
        const outSvg = vscode.Uri.file(path.join(tmpDir, 'rr.svg'));
        const outHtml = vscode.Uri.file(path.join(tmpDir, 'rr.html'));
        try {
            (vscode.window as unknown as { showSaveDialog: typeof vscode.window.showSaveDialog }).showSaveDialog = async () => outSvg;
            await single.handleMessage?.({ type: 'exportSvg' });
            assert.ok(fs.existsSync(outSvg.fsPath));

            (vscode.window as unknown as { showSaveDialog: typeof vscode.window.showSaveDialog }).showSaveDialog = async () => outHtml;
            await single.handleMessage?.({ type: 'exportHtml' });
            assert.ok(fs.existsSync(outHtml.fsPath));

            (vscode.window as unknown as { showSaveDialog: typeof vscode.window.showSaveDialog }).showSaveDialog = async () => undefined;
            await single.handleMessage?.({ type: 'exportSvg' });
        } finally {
            (vscode.window as unknown as { showSaveDialog: typeof vscode.window.showSaveDialog }).showSaveDialog = origSave;
        }

        const all = await vscode.commands.executeCommand<IPanelHandle>('lark-parser.showRailroadAll', grammarUri);
        assert.ok(all);
        await all.refresh?.();
    });

    test('Opens Dependency and LALR(1) Graph panels and exports SVG/DOT', async () => {
        const dep = await vscode.commands.executeCommand<IPanelHandle>('lark-parser.showDependencyGraph', grammarUri);
        assert.ok(dep);
        openedPanels.push(dep);
        await dep.handleMessage?.({ type: 'ready' });
        await dep.handleMessage?.({ type: 'setDepOptions', includeTerminals: false, includeImported: false });
        await dep.handleMessage?.({ type: 'saveNodePosition', graphKey: `dependency:${grammarUri.toString()}`, nodeId: 'expr', x: 120, y: 80 });
        await dep.handleMessage?.({ type: 'saveNodePosition', graphKey: `dependency:${grammarUri.toString()}`, nodeId: 'expr', x: Number.NaN, y: 80 });

        const origSave = vscode.window.showSaveDialog;
        const outSvg = vscode.Uri.file(path.join(tmpDir, 'graph.svg'));
        const outDot = vscode.Uri.file(path.join(tmpDir, 'graph.dot'));
        try {
            (vscode.window as unknown as { showSaveDialog: typeof vscode.window.showSaveDialog }).showSaveDialog = async () => outSvg;
            await dep.handleMessage?.({ type: 'exportSvg' });
            assert.ok(fs.existsSync(outSvg.fsPath));
            (vscode.window as unknown as { showSaveDialog: typeof vscode.window.showSaveDialog }).showSaveDialog = async () => outDot;
            await dep.handleMessage?.({ type: 'exportDot' });
            assert.ok(fs.existsSync(outDot.fsPath));
        } finally {
            (vscode.window as unknown as { showSaveDialog: typeof vscode.window.showSaveDialog }).showSaveDialog = origSave;
        }

        await dep.handleMessage?.({ type: 'resetLayout' });
        await dep.handleMessage?.({ type: 'switchTab', tab: 'lalr' });
        await dep.handleMessage?.({ type: 'setRuleFilter', ruleFilter: 'expr' });
        await dep.handleMessage?.({ type: 'navigateToRange', uri: grammarUri.toString(), line: 1, character: 0 });
        await dep.handleMessage?.({ type: 'unknown' });

        const lalr = await vscode.commands.executeCommand<IPanelHandle>('lark-parser.showLalrGraph', grammarUri);
        assert.ok(lalr);
        await lalr.refresh?.();
    });

    test('Opens Live Playground panel, exercises exports, prompts, and error guards', async () => {
        const pg = await vscode.commands.executeCommand<IPanelHandle>('lark-parser.openPlayground', grammarUri, 'start', '1 + 2');
        assert.ok(pg);
        openedPanels.push(pg);
        await pg.handleMessage?.({ type: 'ready' });
        await pg.handleMessage?.({ type: 'parse', inputText: '1 + 2 + 3', startRule: 'start', parser: 'earley', lexer: 'auto', ambiguity: 'explicit', keepAllTokens: false, maybePlaceholders: false });
        await pg.handleMessage?.({ type: 'setViewOptions', layoutMode: 'cluster', orientation: 'horizontal', showAllAmbigBranches: true });
        await pg.handleMessage?.({ type: 'toggleCollapse', nodeId: 'n0' });
        await pg.handleMessage?.({ type: 'toggleCollapse', nodeId: 'n0' });
        await pg.handleMessage?.({ type: 'selectAmbigBranch', ambigId: 'n1', ambigIndex: 1 });

        const origShowInputBox = vscode.window.showInputBox;
        const origShowInfo = vscode.window.showInformationMessage;
        const origSave = vscode.window.showSaveDialog;
        try {
            (vscode.window as unknown as { showInputBox: typeof vscode.window.showInputBox }).showInputBox = async () => undefined;
            await pg.handleMessage?.({ type: 'promptSaveCase' });

            (vscode.window as unknown as { showInputBox: typeof vscode.window.showInputBox }).showInputBox = async () => 'Prompted add';
            (vscode.window as unknown as { showInformationMessage: typeof vscode.window.showInformationMessage }).showInformationMessage = async () => 'Show in Testing';
            await pg.handleMessage?.({ type: 'promptSaveCase' });

            const outJson = vscode.Uri.file(path.join(tmpDir, 'tree.json'));
            const outDot = vscode.Uri.file(path.join(tmpDir, 'tree.dot'));
            const outSvg = vscode.Uri.file(path.join(tmpDir, 'tree.svg'));
            (vscode.window as unknown as { showSaveDialog: typeof vscode.window.showSaveDialog }).showSaveDialog = async () => outSvg;
            await pg.handleMessage?.({ type: 'exportSvg' });
            (vscode.window as unknown as { showSaveDialog: typeof vscode.window.showSaveDialog }).showSaveDialog = async () => outJson;
            await pg.handleMessage?.({ type: 'exportJson' });
            (vscode.window as unknown as { showSaveDialog: typeof vscode.window.showSaveDialog }).showSaveDialog = async () => outDot;
            await pg.handleMessage?.({ type: 'exportDot' });
            assert.ok(fs.existsSync(outSvg.fsPath));
            assert.ok(fs.existsSync(outJson.fsPath));
            assert.ok(fs.existsSync(outDot.fsPath));
        } finally {
            (vscode.window as unknown as { showInputBox: typeof vscode.window.showInputBox }).showInputBox = origShowInputBox;
            (vscode.window as unknown as { showInformationMessage: typeof vscode.window.showInformationMessage }).showInformationMessage = origShowInfo;
            (vscode.window as unknown as { showSaveDialog: typeof vscode.window.showSaveDialog }).showSaveDialog = origSave;
        }
        await pg.handleMessage?.({ type: 'unknown' });
    });

    test('Covers PlaygroundInputLink self-link guard, file transition, diagnostics, and panelHelpers', async () => {
        const pg = await vscode.commands.executeCommand<IPanelHandle>('lark-parser.openPlayground', grammarUri, 'start', '1 + *');
        assert.ok(pg);
        if (!openedPanels.includes(pg)) {
            openedPanels.push(pg);
        }

        // Calling openInputInEditor twice reuses the same untitled doc
        await pg.handleMessage?.({ type: 'openInputInEditor' });
        const linkedUri = pg.getLinkedInputUri?.();
        assert.ok(linkedUri);
        await pg.handleMessage?.({ type: 'openInputInEditor' });
        assert.strictEqual(pg.getLinkedInputUri?.()?.toString(), linkedUri.toString());

        const linkedDoc = await vscode.workspace.openTextDocument(linkedUri);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(linkedUri, new vscode.Range(0, 0, linkedDoc.lineCount, 0), '1 + 2');
        await vscode.workspace.applyEdit(edit);
        await pg.handleMessage?.({ type: 'parse', parser: 'lalr' });
        assert.strictEqual(linkedDoc.getText(), '1 + 2');

        await pg.handleMessage?.({ type: 'parse', inputText: '1 + *', startRule: 'start', parser: 'lalr' });
        assert.ok(vscode.languages.getDiagnostics(linkedUri).length > 0);
        await pg.handleMessage?.({ type: 'focusError' });
        await pg.handleMessage?.({ type: 'selectInputOffsets', startOffset: 0, endOffset: 3 });

        // Transition untitled -> real file via linkFromDialog (clears previous diagnostics)
        const origOpenDialog = vscode.window.showOpenDialog;
        try {
            (vscode.window as unknown as { showOpenDialog: typeof vscode.window.showOpenDialog }).showOpenDialog = async () => [grammarUri];
            await pg.handleMessage?.({ type: 'linkInputFile' });
            assert.strictEqual(pg.getLinkedInputUri?.()?.toString(), linkedUri.toString(), 'Self-link guard must reject grammar URI');

            (vscode.window as unknown as { showOpenDialog: typeof vscode.window.showOpenDialog }).showOpenDialog = async () => undefined;
            await pg.handleMessage?.({ type: 'linkInputFile' });

            (vscode.window as unknown as { showOpenDialog: typeof vscode.window.showOpenDialog }).showOpenDialog = async () => [sampleInputUri];
            await pg.handleMessage?.({ type: 'linkInputFile' });
            assert.strictEqual(pg.getLinkedInputUri?.()?.toString(), sampleInputUri.toString());
            assert.strictEqual(vscode.languages.getDiagnostics(linkedUri).length, 0);
        } finally {
            (vscode.window as unknown as { showOpenDialog: typeof vscode.window.showOpenDialog }).showOpenDialog = origOpenDialog;
        }

        await pg.handleMessage?.({ type: 'unlinkInput' });
        assert.strictEqual(pg.getLinkedInputUri?.(), undefined);

        // Direct PlaygroundInputLink unlinked safety guards
        const link = new PlaygroundInputLink(() => pg.getPanel(), () => grammarUri.toString(), () => undefined, () => undefined);
        try {
            assert.strictEqual(link.readCurrentText(), undefined);
            assert.strictEqual(await link.replaceText('x'), false);
            assert.strictEqual(await link.unlink(), undefined);
            await link.selectOffsets(Number.NaN, 2);
            await link.focusError(null);
            link.updateDiagnostics(null);
        } finally {
            link.dispose();
        }

        // panelHelpers edge branches
        assert.strictEqual(detectSymbolAtCursor(undefined), undefined);
        await navigateToLarkLocation('javascript:alert(1)', 0, 0);
        await navigateToLarkLocation('file:///nonexistent-xyz/nope.lark', -1, -1);
        const origSave = vscode.window.showSaveDialog;
        try {
            (vscode.window as unknown as { showSaveDialog: typeof vscode.window.showSaveDialog }).showSaveDialog = async () => undefined;
            assert.strictEqual(await saveExportedContent('x.svg', { SVG: ['svg'] }, '<svg/>'), false);
        } finally {
            (vscode.window as unknown as { showSaveDialog: typeof vscode.window.showSaveDialog }).showSaveDialog = origSave;
        }
    });

    test('Emits Test Rule CodeLens when enabled by default', async () => {
        const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', grammarUri);
        assert.ok(Array.isArray(lenses));
        assert.ok(lenses.some((lens) => lens.command?.command === 'lark-parser.openPlayground'));
    });
});
