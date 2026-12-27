import * as path from 'path';
import * as vscode from 'vscode';
import { clampOffsetSpan, computeErrorSpan } from '../visualization/playgroundHelpers';
import type { ILarkParseError } from '../visualization/types';

export interface ILinkedInputState {
    linked: boolean;
    fileName?: string;
    uri?: string;
    line?: number;
    character?: number;
}

export class PlaygroundInputLink implements vscode.Disposable {
    private linkedUri: vscode.Uri | undefined;
    private readonly diagnostics: vscode.DiagnosticCollection;
    private readonly disposables: vscode.Disposable[] = [];
    private cursorTimer: NodeJS.Timeout | undefined;

    constructor(
        private readonly getPanel: () => vscode.WebviewPanel,
        private readonly getGrammarUri: () => string | undefined,
        private readonly onTextChanged: (text: string) => void,
        private readonly onStateChanged: (state: ILinkedInputState) => void
    ) {
        this.diagnostics = vscode.languages.createDiagnosticCollection('lark-playground');
        this.disposables.push(
            this.diagnostics,
            vscode.workspace.onDidChangeTextDocument((event) => this.handleDocChange(event)),
            vscode.workspace.onDidCloseTextDocument((doc) => this.handleDocClose(doc)),
            vscode.window.onDidChangeTextEditorSelection((event) => this.handleSelectionChange(event))
        );
    }

    public getLinkedUri(): vscode.Uri | undefined {
        return this.linkedUri;
    }

    public readCurrentText(): string | undefined {
        if (!this.linkedUri) {
            return undefined;
        }
        const doc = vscode.workspace.textDocuments.find(
            (item) => item.uri.toString() === this.linkedUri?.toString()
        );
        return doc?.getText();
    }

    public getState(): ILinkedInputState {
        if (!this.linkedUri) {
            return { linked: false };
        }
        const editor = this.findVisibleEditor();
        const activePos = editor?.selection.active;
        return {
            linked: true,
            fileName: this.formatDisplayName(this.linkedUri),
            uri: this.linkedUri.toString(),
            line: activePos ? activePos.line + 1 : 1,
            character: activePos ? activePos.character + 1 : 1
        };
    }

    public async openInEditor(initialText: string): Promise<void> {
        if (this.linkedUri) {
            await this.revealLinkedEditor(this.linkedUri);
            this.onStateChanged(this.getState());
            return;
        }
        const doc = await vscode.workspace.openTextDocument({ content: initialText });
        await this.attachDocument(doc);
    }

    public async linkFromDialog(): Promise<void> {
        const picked = await vscode.window.showOpenDialog({
            canSelectMany: false,
            canSelectFiles: true,
            canSelectFolders: false,
            openLabel: 'Link Input File'
        });
        if (!picked || picked.length === 0) {
            return;
        }
        const targetUri = picked[0];
        if (this.isSameAsGrammar(targetUri)) {
            void vscode.window.showWarningMessage(
                'Cannot link the active .lark grammar file as its own playground input.'
            );
            return;
        }
        const doc = await vscode.workspace.openTextDocument(targetUri);
        await this.attachDocument(doc);
    }

    public async unlink(): Promise<string | undefined> {
        if (!this.linkedUri) {
            return undefined;
        }
        const doc = vscode.workspace.textDocuments.find(
            (item) => item.uri.toString() === this.linkedUri?.toString()
        );
        const preservedText = doc?.getText();
        this.diagnostics.delete(this.linkedUri);
        this.linkedUri = undefined;
        this.onStateChanged({ linked: false });
        return preservedText;
    }

    public async replaceText(newText: string): Promise<boolean> {
        if (!this.linkedUri) {
            return false;
        }
        const doc = vscode.workspace.textDocuments.find(
            (item) => item.uri.toString() === this.linkedUri?.toString()
        );
        if (!doc) {
            return false;
        }
        const lastLine = Math.max(0, doc.lineCount - 1);
        const fullRange = new vscode.Range(0, 0, lastLine, doc.lineAt(lastLine).text.length);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(doc.uri, fullRange, newText);
        return vscode.workspace.applyEdit(edit);
    }

    public updateDiagnostics(error: ILarkParseError | null | undefined): void {
        if (!this.linkedUri) {
            return;
        }
        if (!error) {
            this.diagnostics.delete(this.linkedUri);
            return;
        }
        const span = computeErrorSpan(error);
        const range = new vscode.Range(span.startLine, span.startChar, span.endLine, span.endChar);
        const expectedSuffix = error.expected?.length
            ? ` (Expected: ${error.expected.join(', ')})`
            : '';
        const diagnostic = new vscode.Diagnostic(
            range,
            `${error.message}${expectedSuffix}`,
            vscode.DiagnosticSeverity.Error
        );
        diagnostic.source = 'Lark Playground';
        diagnostic.code = error.kind;
        this.diagnostics.set(this.linkedUri, [diagnostic]);
    }

    public async selectOffsets(startOffset: unknown, endOffset: unknown): Promise<void> {
        if (!this.linkedUri) {
            return;
        }
        const doc = vscode.workspace.textDocuments.find(
            (item) => item.uri.toString() === this.linkedUri?.toString()
        );
        if (!doc) {
            return;
        }
        const span = clampOffsetSpan(startOffset, endOffset, doc.getText().length);
        if (!span) {
            return;
        }
        const editor = await this.revealLinkedEditor(doc.uri);
        const range = new vscode.Range(doc.positionAt(span.startOffset), doc.positionAt(span.endOffset));
        editor.selection = new vscode.Selection(range.start, range.end);
        editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }

    public async focusError(error: ILarkParseError | null | undefined): Promise<void> {
        if (!this.linkedUri || !error) {
            return;
        }
        const editor = await this.revealLinkedEditor(this.linkedUri);
        const span = computeErrorSpan(error);
        const range = new vscode.Range(span.startLine, span.startChar, span.endLine, span.endChar);
        editor.selection = new vscode.Selection(range.start, range.end);
        editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }

    private async attachDocument(doc: vscode.TextDocument): Promise<void> {
        if (this.linkedUri) {
            this.diagnostics.delete(this.linkedUri);
        }
        this.linkedUri = doc.uri;
        await this.revealLinkedEditor(doc.uri);
        this.onTextChanged(doc.getText());
        this.onStateChanged(this.getState());
    }

    private async revealLinkedEditor(uri: vscode.Uri): Promise<vscode.TextEditor> {
        const panel = this.getPanel();
        const existing = vscode.window.visibleTextEditors.find(
            (ed) => ed.document.uri.toString() === uri.toString()
        );
        if (existing) {
            return vscode.window.showTextDocument(existing.document, {
                viewColumn: existing.viewColumn,
                preserveFocus: false
            });
        }

        const grammarEditor = this.findGrammarEditor();
        const inputColumn =
            panel.viewColumn === vscode.ViewColumn.Two
                ? vscode.ViewColumn.Two
                : grammarEditor?.viewColumn === vscode.ViewColumn.One
                  ? vscode.ViewColumn.Two
                  : vscode.ViewColumn.Beside;
        const editor = await vscode.window.showTextDocument(uri, {
            viewColumn: inputColumn,
            preserveFocus: false
        });
        if (panel.viewColumn === inputColumn) {
            const panelColumn =
                inputColumn === vscode.ViewColumn.Two ? vscode.ViewColumn.Three : vscode.ViewColumn.Beside;
            panel.reveal(panelColumn, true);
        }
        return editor;
    }

    private handleDocChange(event: vscode.TextDocumentChangeEvent): void {
        if (this.linkedUri && event.document.uri.toString() === this.linkedUri.toString()) {
            this.onTextChanged(event.document.getText());
        }
    }

    private handleDocClose(doc: vscode.TextDocument): void {
        if (this.linkedUri && doc.uri.toString() === this.linkedUri.toString()) {
            this.diagnostics.delete(this.linkedUri);
            this.linkedUri = undefined;
            this.onStateChanged({ linked: false });
        }
    }

    private handleSelectionChange(event: vscode.TextEditorSelectionChangeEvent): void {
        if (!this.linkedUri || event.textEditor.document.uri.toString() !== this.linkedUri.toString()) {
            return;
        }
        if (this.cursorTimer) {
            clearTimeout(this.cursorTimer);
        }
        this.cursorTimer = setTimeout(() => {
            this.onStateChanged(this.getState());
        }, 60);
    }

    private findVisibleEditor(): vscode.TextEditor | undefined {
        if (!this.linkedUri) {
            return undefined;
        }
        return vscode.window.visibleTextEditors.find(
            (ed) => ed.document.uri.toString() === this.linkedUri?.toString()
        );
    }

    private findGrammarEditor(): vscode.TextEditor | undefined {
        const uri = this.getGrammarUri();
        if (!uri) {
            return undefined;
        }
        return vscode.window.visibleTextEditors.find((ed) => ed.document.uri.toString() === uri);
    }

    private isSameAsGrammar(uri: vscode.Uri): boolean {
        const grammarUri = this.getGrammarUri();
        return Boolean(grammarUri && grammarUri === uri.toString());
    }

    private formatDisplayName(uri: vscode.Uri): string {
        if (uri.scheme === 'untitled') {
            return path.basename(uri.path) || 'Untitled input';
        }
        return path.basename(uri.fsPath || uri.path);
    }

    public dispose(): void {
        if (this.cursorTimer) {
            clearTimeout(this.cursorTimer);
        }
        this.diagnostics.clear();
        for (const d of this.disposables) {
            d.dispose();
        }
        this.disposables.length = 0;
    }
}
