import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { cloneEditWithConfirmation } from '../refactoring';

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollUntil<T>(
    fn: () => PromiseLike<T | undefined>,
    predicate: (val: T | undefined) => boolean,
    timeoutMs: number = 15000,
    intervalMs: number = 250
): Promise<T | undefined> {
    const deadline = Date.now() + timeoutMs;
    let lastValue: T | undefined;
    while (Date.now() < deadline) {
        lastValue = await fn();
        if (predicate(lastValue)) {
            return lastValue;
        }
        await sleep(intervalMs);
    }
    return lastValue;
}

function applyTextEditsToString(source: string, edits: vscode.TextEdit[]): string {
    const lines = source.split('\n');
    const offsetAt = (pos: vscode.Position): number => {
        let offset = 0;
        for (let i = 0; i < pos.line; i++) {
            offset += lines[i].length + 1;
        }
        return offset + pos.character;
    };

    const sorted = [...edits].sort((a, b) => offsetAt(b.range.start) - offsetAt(a.range.start));
    let output = source;
    for (const edit of sorted) {
        const start = offsetAt(edit.range.start);
        const end = offsetAt(edit.range.end);
        output = output.slice(0, start) + edit.newText + output.slice(end);
    }
    return output;
}

suite('Lark Extension E2E Test Suite', () => {
    let tmpDir: string;

    suiteSetup(async () => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-vscode-e2e-'));
        fs.writeFileSync(
            path.join(tmpDir, '.lark-formatter.toml'),
            'align_colons = "none"\ncomment_style = "#"\n',
            'utf8'
        );

        await vscode.workspace
            .getConfiguration('lark')
            .update('server.enabled', true, vscode.ConfigurationTarget.Global);
        await vscode.workspace
            .getConfiguration('lark')
            .update('codeLens.references.enabled', true, vscode.ConfigurationTarget.Global);

        const ext = vscode.extensions.getExtension('dynova.vscode-lark-parser');
        assert.ok(ext, 'Extension dynova.vscode-lark-parser must be discoverable');
        if (!ext.isActive) {
            await ext.activate();
        }
    });

    suiteTeardown(async () => {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await vscode.workspace
            .getConfiguration('lark')
            .update('server.enabled', undefined, vscode.ConfigurationTarget.Global);
        await vscode.workspace
            .getConfiguration('lark')
            .update('grammar.importPaths', undefined, vscode.ConfigurationTarget.Global);
        await vscode.workspace
            .getConfiguration('lark')
            .update('codeLens.references.enabled', undefined, vscode.ConfigurationTarget.Global);
        await vscode.workspace
            .getConfiguration('lark')
            .update('codeLens.improvements.enabled', undefined, vscode.ConfigurationTarget.Global);
        await vscode.workspace
            .getConfiguration('lark')
            .update('analysis.parser', undefined, vscode.ConfigurationTarget.Global);
        await vscode.workspace
            .getConfiguration('lark')
            .update('format.commentStyle', undefined, vscode.ConfigurationTarget.Global);
        await vscode.workspace
            .getConfiguration('lark')
            .update('format.alignColons', undefined, vscode.ConfigurationTarget.Global);
        if (tmpDir && fs.existsSync(tmpDir)) {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    test('activates extension and registers all v0.7.0 commands', async () => {
        const ext = vscode.extensions.getExtension('dynova.vscode-lark-parser');
        assert.ok(ext?.isActive);

        const registeredCommands = await vscode.commands.getCommands(true);
        assert.ok(registeredCommands.includes('lark-parser.showLogs'));
        assert.ok(registeredCommands.includes('lark-parser.restart'));
        assert.ok(registeredCommands.includes('lark-parser.revealRange'));
        assert.ok(registeredCommands.includes('lark-parser.showReferences'));
        assert.ok(registeredCommands.includes('lark-parser.openImportedGrammar'));
        assert.ok(registeredCommands.includes('lark-parser.extractRule'));
        assert.ok(registeredCommands.includes('lark-parser.extractTerminal'));
        assert.ok(registeredCommands.includes('lark-parser.extractToFile'));
        assert.ok(registeredCommands.includes('lark-parser.convertToTemplate'));
        assert.ok(registeredCommands.includes('lark-parser.applyImprovement'));
        assert.ok(registeredCommands.includes('lark-parser.dismissImprovement'));
        assert.ok(registeredCommands.includes('lark-parser.resetDismissedImprovements'));
        assert.strictEqual(
            registeredCommands.includes('lark-parser.removeBundledEnvironment'),
            false
        );
    });

    test('provides symbols, formatting, folding, semantic tokens, CodeLens, and multi-file navigation/rename', async () => {
        const sharedDir = path.join(tmpDir, 'shared_grammars');
        fs.mkdirSync(sharedDir, { recursive: true });
        fs.writeFileSync(
            path.join(sharedDir, 'extra.lark'),
            'EXTRA_TOK: "extra"\n',
            'utf8'
        );

        await vscode.workspace
            .getConfiguration('lark')
            .update('grammar.importPaths', [sharedDir], vscode.ConfigurationTarget.Global);

        const basePath = path.join(tmpDir, 'base.lark');
        const baseSource = [
            '// Base grammar definitions',
            'expr: NUMBER',
            '    | "(" expr ")"',
            '%import common.NUMBER',
            ''
        ].join('\n');
        fs.writeFileSync(basePath, baseSource, 'utf8');

        const mainPath = path.join(tmpDir, 'main.lark');
        const mainSource = [
            '// #region Imports',
            '%import .base.expr',
            '%import common.WS',
            '// #endregion',
            'sep{item}: item ("," item)*',
            'start: sep{expr} -> root_node',
            '    | expr // second branch',
            '%ignore WS',
            ''
        ].join('\n');
        fs.writeFileSync(mainPath, mainSource, 'utf8');

        const doc = await vscode.workspace.openTextDocument(mainPath);
        await vscode.window.showTextDocument(doc);
        assert.strictEqual(doc.languageId, 'lark');

        const symbols = await pollUntil(
            () =>
                vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
                    'vscode.executeDocumentSymbolProvider',
                    doc.uri
                ),
            (res) => Array.isArray(res) && res.length >= 2
        );

        assert.ok(Array.isArray(symbols) && symbols.length >= 2);
        const ruleSymbol = symbols.find((s) => s.name === 'start');
        assert.strictEqual(ruleSymbol?.kind, vscode.SymbolKind.Method);

        if (ruleSymbol) {
            await vscode.commands.executeCommand(
                'lark-parser.revealRange',
                doc,
                ruleSymbol.selectionRange
            );
            assert.deepStrictEqual(
                vscode.window.activeTextEditor?.selection.start,
                ruleSymbol.selectionRange.start
            );
        }

        // Allow debounced symbol/import view sync to run
        await sleep(400);

        // Cross-file Go to Definition: `WS` on line 2 (`%import common.WS`) -> `common.lark`
        const wsDefs = await pollUntil(
            () =>
                vscode.commands.executeCommand<Array<vscode.Location | vscode.LocationLink>>(
                    'vscode.executeDefinitionProvider',
                    doc.uri,
                    new vscode.Position(2, 16)
                ),
            (res) => Array.isArray(res) && res.length > 0
        );
        assert.ok(Array.isArray(wsDefs) && wsDefs.length > 0);
        const wsDefUri = 'uri' in wsDefs[0] ? wsDefs[0].uri : wsDefs[0].targetUri;
        assert.ok(wsDefUri.fsPath.endsWith('common.lark'));

        // Cross-file Go to Definition: `expr` on line 6 (`    | expr`) -> `base.lark`
        const exprDefs = await pollUntil(
            () =>
                vscode.commands.executeCommand<Array<vscode.Location | vscode.LocationLink>>(
                    'vscode.executeDefinitionProvider',
                    doc.uri,
                    new vscode.Position(6, 7)
                ),
            (res) => Array.isArray(res) && res.length > 0
        );
        assert.ok(Array.isArray(exprDefs) && exprDefs.length > 0);
        const exprDefUri = 'uri' in exprDefs[0] ? exprDefs[0].uri : exprDefs[0].targetUri;
        assert.strictEqual(path.resolve(exprDefUri.fsPath), path.resolve(basePath));

        // Cross-file Find References on `expr`
        const exprRefs = await vscode.commands.executeCommand<vscode.Location[]>(
            'vscode.executeReferenceProvider',
            doc.uri,
            new vscode.Position(6, 7)
        );
        assert.ok(Array.isArray(exprRefs) && exprRefs.length >= 2);
        const refFiles = new Set(exprRefs.map((loc) => path.basename(loc.uri.fsPath)));
        assert.ok(refFiles.has('base.lark'));
        assert.ok(refFiles.has('main.lark'));

        // Cross-file Rename Symbol: rename `expr` -> `expression` across `base.lark` and `main.lark`
        const renameEdit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>(
            'vscode.executeDocumentRenameProvider',
            doc.uri,
            new vscode.Position(6, 7),
            'expression'
        );
        assert.ok(renameEdit);
        const editedFiles = new Set(
            renameEdit.entries().map(([uri]) => path.basename(uri.fsPath))
        );
        assert.ok(editedFiles.has('base.lark'));
        assert.ok(editedFiles.has('main.lark'));
    });

    test('provides CodeLens, AST/region folding, semantic tokens, formatting, and openImportedGrammar', async () => {
        const basePath = path.join(tmpDir, 'base.lark');
        const mainPath = path.join(tmpDir, 'main.lark');
        const doc = await vscode.workspace.openTextDocument(mainPath);
        await vscode.window.showTextDocument(doc);

        // CodeLens provider & serialized showReferences command
        const lenses = await pollUntil(
            () =>
                vscode.commands.executeCommand<vscode.CodeLens[]>(
                    'vscode.executeCodeLensProvider',
                    doc.uri
                ),
            (res) => Array.isArray(res) && res.length >= 2
        );
        assert.ok(Array.isArray(lenses) && lenses.length >= 2);
        const sepLens = lenses.find((l) => l.command?.command === 'lark-parser.showReferences');
        assert.ok(sepLens?.command?.arguments && sepLens.command.arguments.length === 3);
        await vscode.commands.executeCommand(
            'lark-parser.showReferences',
            ...sepLens.command.arguments
        );

        // AST + #region Folding Ranges
        const folds = await pollUntil(
            () =>
                vscode.commands.executeCommand<vscode.FoldingRange[]>(
                    'vscode.executeFoldingRangeProvider',
                    doc.uri
                ),
            (res) => Array.isArray(res) && res.length >= 2
        );
        assert.ok(Array.isArray(folds) && folds.length >= 2);
        assert.ok(folds.some((f) => f.start === 0 && f.end === 3));

        // Semantic Tokens provider
        const semanticTokens = await pollUntil(
            () =>
                vscode.commands.executeCommand<vscode.SemanticTokens>(
                    'vscode.provideDocumentSemanticTokens',
                    doc.uri
                ),
            (res) => Boolean(res && res.data && res.data.length > 0)
        );
        assert.ok(semanticTokens && semanticTokens.data.length >= 20);

        // Formatting via LSP
        const edits = await pollUntil(
            () =>
                vscode.commands.executeCommand<vscode.TextEdit[]>(
                    'vscode.executeFormatDocumentProvider',
                    doc.uri,
                    { tabSize: 4, insertSpaces: true }
                ),
            (res) => Array.isArray(res) && res.length > 0
        );
        assert.ok(Array.isArray(edits) && edits.length > 0);
        const formattedText = applyTextEditsToString(doc.getText(), edits);
        assert.ok(formattedText.includes('# second branch'));

        // Open imported grammar command with serialized targetRange
        await vscode.commands.executeCommand('lark-parser.openImportedGrammar', basePath, {
            start: { line: 1, character: 0 },
            end: { line: 1, character: 4 }
        });
        assert.strictEqual(
            path.resolve(vscode.window.activeTextEditor?.document.uri.fsPath ?? ''),
            path.resolve(basePath)
        );
        assert.strictEqual(vscode.window.activeTextEditor?.selection.start.line, 1);
    });

    test('supports Phase 2 LALR diagnostics, quick fixes, improvement CodeLens, and interactive refactorings', async () => {
        const quickFixPath = path.join(tmpDir, 'phase2_quickfix.lark');
        fs.writeFileSync(quickFixPath, 'start: NUMBER\n', 'utf8');

        const phase2Path = path.join(tmpDir, 'phase2_e2e.lark');
        const extractedPath = path.join(tmpDir, 'phase2_extracted.lark');
        const source = [
            '%import common.NUMBER',
            'start: expr',
            'expr: term "+" term | term "-" term',
            'term: NUMBER',
            ''
        ].join('\n');
        fs.writeFileSync(phase2Path, source, 'utf8');

        await vscode.workspace
            .getConfiguration('lark')
            .update('analysis.parser', 'both', vscode.ConfigurationTarget.Global);
        await vscode.workspace
            .getConfiguration('lark')
            .update('codeLens.improvements.enabled', true, vscode.ConfigurationTarget.Global);

        // 1. Diagnostics + Quick Fix for undefined NUMBER
        const qfDoc = await vscode.workspace.openTextDocument(quickFixPath);
        await vscode.window.showTextDocument(qfDoc);

        const diags = await pollUntil(
            () => Promise.resolve(vscode.languages.getDiagnostics(qfDoc.uri)),
            (res) => Array.isArray(res) && res.length > 0
        );
        assert.ok(Array.isArray(diags) && diags.length > 0);

        const actions = await pollUntil(
            () =>
                vscode.commands.executeCommand<vscode.CodeAction[]>(
                    'vscode.executeCodeActionProvider',
                    qfDoc.uri,
                    new vscode.Range(new vscode.Position(0, 7), new vscode.Position(0, 13))
                ),
            (res) =>
                Array.isArray(res) &&
                res.some((a) => a.title.includes("Import 'NUMBER' from 'common'"))
        );
        assert.ok(
            Array.isArray(actions) &&
                actions.some((a) => a.title.includes("Import 'NUMBER' from 'common'"))
        );

        // 2. Improvement CodeLens (💡), dismiss/reset, and interactive refactorings on valid grammar
        const doc = await vscode.workspace.openTextDocument(phase2Path);
        const editor = await vscode.window.showTextDocument(doc);

        const lenses = await pollUntil(
            () =>
                vscode.commands.executeCommand<vscode.CodeLens[]>(
                    'vscode.executeCodeLensProvider',
                    doc.uri
                ),
            (res) =>
                Array.isArray(res) &&
                res.some((l) => l.command?.command === 'lark-parser.applyImprovement')
        );
        const impLens = lenses?.find(
            (l) => l.command?.command === 'lark-parser.applyImprovement'
        );
        assert.ok(impLens?.command?.arguments && impLens.command.arguments.length === 2);

        // Dismiss and reset improvement programmatically
        await vscode.commands.executeCommand(
            'lark-parser.dismissImprovement',
            impLens.command.arguments[0],
            impLens.command.arguments[1]
        );
        await vscode.commands.executeCommand(
            'lark-parser.resetDismissedImprovements',
            doc.uri
        );

        // Programmatically extract selection to rule `bin_tail`
        editor.selection = new vscode.Selection(
            new vscode.Position(2, 11),
            new vscode.Position(2, 19)
        );
        const extractOk = await vscode.commands.executeCommand<boolean>(
            'lark-parser.extractRule',
            { newName: 'bin_tail', replaceAll: false, preview: false }
        );
        assert.strictEqual(extractOk, true);
        assert.ok(doc.getText().includes('bin_tail'));

        // Programmatically extract `term` into a sibling grammar file with %import
        const extractFileOk = await vscode.commands.executeCommand<boolean>(
            'lark-parser.extractToFile',
            { targetUri: extractedPath, symbolNames: ['term'], preview: false }
        );
        assert.strictEqual(extractFileOk, true);
        assert.ok(doc.getText().includes('%import .phase2_extracted'));
        await doc.save();

        // Verify preview cloning preserves CreateFile alongside text replacements
        const previewTarget = vscode.Uri.file(path.join(tmpDir, 'preview_new.lark'));
        const sourceEdit = new vscode.WorkspaceEdit();
        sourceEdit.replace(
            previewTarget,
            new vscode.Range(new vscode.Position(0, 0), new vscode.Position(0, 0)),
            'new_rule: "x"\n'
        );
        const clonedPreview = cloneEditWithConfirmation(
            sourceEdit,
            'Extract rules to preview_new.lark',
            previewTarget
        );
        assert.strictEqual(clonedPreview.entries().length, 1);
        assert.strictEqual(clonedPreview.has(previewTarget), true);

        // Restore analysis.parser default for subsequent tests
        await vscode.workspace
            .getConfiguration('lark')
            .update('analysis.parser', undefined, vscode.ConfigurationTarget.Global);
    });

    test('switches dynamically to fallback formatter 0.4.0 when language server is disabled', async () => {
        await vscode.workspace
            .getConfiguration('lark')
            .update('server.enabled', false, vscode.ConfigurationTarget.Global);

        // Allow lifecycle queue to stop LSP client and activate fallback formatting provider
        await sleep(1500);

        const fallbackPath = path.join(tmpDir, 'fallback_sample.lark');
        const rawSource = [
            '// Fallback header',
            'first_rule: "a"|"b"',
            '// lark-fmt: off',
            'raw_rule:   "x"  |  "y"',
            '// lark-fmt: on',
            'second: "c"',
            ''
        ].join('\n');
        fs.writeFileSync(fallbackPath, rawSource, 'utf8');

        const doc = await vscode.workspace.openTextDocument(fallbackPath);
        await vscode.window.showTextDocument(doc);

        const edits = await pollUntil(
            () =>
                vscode.commands.executeCommand<vscode.TextEdit[]>(
                    'vscode.executeFormatDocumentProvider',
                    doc.uri,
                    { tabSize: 4, insertSpaces: true }
                ),
            (res) => Array.isArray(res) && res.length > 0,
            10000
        );

        assert.ok(Array.isArray(edits) && edits.length > 0);
        const formattedText = applyTextEditsToString(doc.getText(), edits);
        assert.ok(formattedText.includes('# Fallback header'));
        assert.ok(formattedText.includes('first_rule: "a"'));
        assert.ok(formattedText.includes('raw_rule:   "x"  |  "y"'));

        const rangeEdits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
            'vscode.executeFormatRangeProvider',
            doc.uri,
            new vscode.Range(new vscode.Position(1, 0), new vscode.Position(1, 18)),
            { tabSize: 4, insertSpaces: true }
        );
        assert.ok(Array.isArray(rangeEdits) && rangeEdits.length > 0);

        const invalidPath = path.join(tmpDir, 'invalid_sample.lark');
        fs.writeFileSync(invalidPath, 'broken syntax :::\n', 'utf8');
        const invalidDoc = await vscode.workspace.openTextDocument(invalidPath);
        await vscode.window.showTextDocument(invalidDoc);

        const invalidEdits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
            'vscode.executeFormatDocumentProvider',
            invalidDoc.uri,
            { tabSize: 4, insertSpaces: true }
        );
        assert.ok(!invalidEdits || invalidEdits.length === 0);

        // Verify lark.format.* fallback settings in a directory WITHOUT .lark-formatter.toml
        const noTomlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-vscode-e2e-notoml-'));
        try {
            const noTomlPath = path.join(noTomlDir, 'fallback_settings.lark');
            fs.writeFileSync(
                noTomlPath,
                '// Settings fallback\nlong_rule: "a"\nx: "b"\n',
                'utf8'
            );
            await vscode.workspace
                .getConfiguration('lark')
                .update('format.commentStyle', '#', vscode.ConfigurationTarget.Global);
            await vscode.workspace
                .getConfiguration('lark')
                .update('format.alignColons', 'none', vscode.ConfigurationTarget.Global);

            const noTomlDoc = await vscode.workspace.openTextDocument(noTomlPath);
            await vscode.window.showTextDocument(noTomlDoc);
            const fbEdits = await pollUntil(
                () =>
                    vscode.commands.executeCommand<vscode.TextEdit[]>(
                        'vscode.executeFormatDocumentProvider',
                        noTomlDoc.uri,
                        { tabSize: 4, insertSpaces: true }
                    ),
                (res) => Array.isArray(res) && res.length > 0,
                10000
            );
            assert.ok(Array.isArray(fbEdits) && fbEdits.length > 0);
            const fbText = applyTextEditsToString(noTomlDoc.getText(), fbEdits);
            assert.ok(fbText.includes('# Settings fallback'));
            assert.ok(fbText.includes('x: "b"'));
        } finally {
            fs.rmSync(noTomlDir, { recursive: true, force: true });
        }
    });
});
