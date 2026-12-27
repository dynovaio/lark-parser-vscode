import * as vscode from 'vscode';
import { extensionLogger } from '../logger';
import {
    buildWebviewCsp,
    buildWebviewDocument,
    createNonce,
    isAllowedLarkUri
} from './webviewSecurity';

export function createWebviewPanel(
    extensionUri: vscode.Uri,
    viewType: string,
    title: string,
    scriptFile: string,
    styles: string,
    body: string
): vscode.WebviewPanel {
    const panel = vscode.window.createWebviewPanel(viewType, title, vscode.ViewColumn.Beside, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
            vscode.Uri.joinPath(extensionUri, 'dist', 'webviews'),
            vscode.Uri.joinPath(extensionUri, 'images')
        ]
    });

    const nonce = createNonce();
    const scriptUri = panel.webview.asWebviewUri(
        vscode.Uri.joinPath(extensionUri, 'dist', 'webviews', scriptFile)
    );
    const csp = buildWebviewCsp(panel.webview, nonce);
    panel.webview.html = buildWebviewDocument({
        title,
        csp,
        nonce,
        scriptUri: scriptUri.toString(),
        styles,
        body
    });
    return panel;
}

export async function saveExportedContent(
    defaultFileName: string,
    filters: Record<string, string[]>,
    content: string
): Promise<boolean> {
    const activeUri = vscode.window.activeTextEditor?.document.uri;
    const baseDir =
        activeUri && activeUri.scheme === 'file'
            ? vscode.Uri.joinPath(activeUri, '..', defaultFileName)
            : vscode.Uri.file(defaultFileName);
    const targetUri = await vscode.window.showSaveDialog({
        defaultUri: baseDir,
        filters
    });
    if (!targetUri) {
        return false;
    }
    await vscode.workspace.fs.writeFile(targetUri, Buffer.from(content, 'utf8'));
    void vscode.window.showInformationMessage(`Exported to ${targetUri.fsPath}`);
    return true;
}

export async function navigateToLarkLocation(
    rawUri: unknown,
    line: unknown,
    character: unknown,
    preserveFocus = false
): Promise<void> {
    if (!isAllowedLarkUri(rawUri)) {
        return;
    }
    const safeLine = typeof line === 'number' && Number.isFinite(line) && line >= 0 ? Math.floor(line) : 0;
    const safeChar =
        typeof character === 'number' && Number.isFinite(character) && character >= 0
            ? Math.floor(character)
            : 0;
    try {
        const uri = vscode.Uri.parse(rawUri);
        const existingEditor = vscode.window.visibleTextEditors.find(
            (ed) => ed.document.uri.toString() === uri.toString()
        );
        const doc = existingEditor?.document ?? (await vscode.workspace.openTextDocument(uri));
        const targetColumn = existingEditor?.viewColumn ?? vscode.ViewColumn.One;
        const editor = await vscode.window.showTextDocument(doc, {
            viewColumn: targetColumn,
            preserveFocus
        });
        const pos = new vscode.Position(safeLine, safeChar);
        editor.selection = new vscode.Selection(pos, pos);
        editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    } catch (error) {
        extensionLogger.debug(`Failed to navigate to ${rawUri}: ${(error as Error).message}`);
    }
}

export function resolveActiveLarkDocument(explicitUri?: string | vscode.Uri): vscode.TextDocument | undefined {
    if (explicitUri) {
        const target = typeof explicitUri === 'string' ? explicitUri : explicitUri.toString();
        const openDoc = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === target);
        if (openDoc) {
            return openDoc;
        }
    }
    const active = vscode.window.activeTextEditor?.document;
    if (active && active.languageId === 'lark') {
        return active;
    }
    return vscode.workspace.textDocuments.find((doc) => doc.languageId === 'lark');
}

export function getWorkspaceRootForUri(uri: vscode.Uri | undefined): string | undefined {
    if (!uri) {
        return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    }
    return (
        vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath ??
        vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
    );
}

export function detectSymbolAtCursor(editor: vscode.TextEditor | undefined): string | undefined {
    if (!editor || editor.document.languageId !== 'lark') {
        return undefined;
    }
    const range = editor.document.getWordRangeAtPosition(
        editor.selection.active,
        /[!?_]?[A-Za-z_][A-Za-z0-9_]*/
    );
    if (!range) {
        return undefined;
    }
    const raw = editor.document.getText(range).replace(/^[!?]/, '');
    return raw || undefined;
}

export const SHARED_WEBVIEW_CSS = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body {
    margin: 0;
    padding: 0;
    font-family: var(--vscode-font-family, system-ui, sans-serif);
    font-size: var(--vscode-font-size, 13px);
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
}
.toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--vscode-panel-border, #cbd5e1);
    background: var(--vscode-editorWidget-background);
}
button, select, input[type="text"], input[type="search"], textarea {
    font-family: inherit;
    font-size: 12px;
    color: var(--vscode-input-foreground, var(--vscode-foreground));
    background: var(--vscode-input-background, var(--vscode-editor-background));
    border: 1px solid var(--vscode-input-border, var(--vscode-panel-border, #94a3b8));
    border-radius: 5px;
    padding: 4px 9px;
}
select {
    appearance: none;
    background-color: var(--vscode-dropdown-background, var(--vscode-input-background));
    border-color: var(--vscode-dropdown-border, var(--vscode-input-border, #64748b));
    color: var(--vscode-dropdown-foreground, var(--vscode-foreground));
    padding-right: 26px;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' fill='none' stroke='%2394a3b8' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 8px center;
    cursor: pointer;
}
@supports (appearance: base-select) {
    select,
    select::picker(select) {
        appearance: base-select;
    }
    select {
        background-image: none;
        padding: 4px 10px;
        min-inline-size: 88px;
        align-items: center;
        gap: 6px;
    }
    select::picker(select) {
        background: var(--vscode-dropdown-background, var(--vscode-editorWidget-background));
        border: 1px solid var(--vscode-dropdown-border, var(--vscode-panel-border, #64748b));
        border-radius: 6px;
        padding: 4px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    }
    select::picker-icon {
        color: var(--vscode-descriptionForeground, #94a3b8);
        transition: rotate 0.15s ease;
    }
    select:open::picker-icon {
        rotate: 180deg;
    }
    select option {
        padding: 5px 8px;
        border-radius: 4px;
        color: var(--vscode-dropdown-foreground, var(--vscode-foreground));
    }
    select option:hover {
        background: var(--vscode-list-hoverBackground);
    }
    select option:checked {
        background: var(--vscode-list-activeSelectionBackground, rgba(124, 58, 237, 0.24));
        color: var(--vscode-list-activeSelectionForeground, var(--vscode-foreground));
    }
}
button {
    cursor: pointer;
    color: var(--vscode-button-secondaryForeground, var(--vscode-foreground));
    background: var(--vscode-button-secondaryBackground, var(--vscode-editorWidget-background));
}
button.primary {
    color: var(--vscode-button-foreground);
    background: var(--vscode-button-background);
    border-color: var(--vscode-button-background);
}
button:hover { opacity: 0.92; }
button:focus-visible, select:focus-visible, input:focus-visible, textarea:focus-visible {
    outline: 2px solid var(--vscode-focusBorder, #2563eb);
    outline-offset: 1px;
}
.toggle-label { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; cursor: pointer; }
.spacer { flex: 1 1 auto; }
.status-text { font-size: 11px; color: var(--vscode-descriptionForeground); }
.tablist {
    display: flex;
    gap: 2px;
    border-bottom: 1px solid var(--vscode-panel-border, #cbd5e1);
    padding: 0 12px;
    background: var(--vscode-editorWidget-background);
}
.tab-btn {
    position: relative;
    border: none;
    border-radius: 0;
    background: transparent;
    padding: 7px 12px;
    color: var(--vscode-descriptionForeground);
    font-weight: 500;
}
.tab-btn[aria-selected="true"] {
    color: var(--vscode-foreground);
}
.tab-btn[aria-selected="true"]::after {
    content: "";
    position: absolute;
    inset: auto 0 0;
    border-block-end: 2px solid var(--vscode-focusBorder, #2563eb);
}
.canvas-stage {
    position: relative;
    flex: 1 1 auto;
    overflow: auto;
    padding: 12px;
    background: var(--vscode-editor-background);
    cursor: grab;
}
.canvas-stage.is-panning {
    cursor: grabbing;
    user-select: none;
}
.zoom-group {
    display: inline-flex;
    align-items: center;
    border: 1px solid var(--vscode-input-border, var(--vscode-panel-border, #94a3b8));
    border-radius: 4px;
    overflow: hidden;
}
.zoom-group button {
    border: none;
    border-radius: 0;
    background: transparent;
    padding: 3px 7px;
}
.zoom-pct {
    font-size: 11px;
    min-width: 42px;
    text-align: center;
    color: var(--vscode-descriptionForeground);
}
.canvas-stage svg {
    display: block;
    transform-origin: top left;
}
.empty-state {
    color: var(--vscode-descriptionForeground);
    padding: 24px;
    text-align: center;
}
.alert-banner {
    padding: 8px 12px;
    border-left: 3px solid #dc2626;
    background: rgba(220, 38, 38, 0.16);
    color: var(--vscode-editor-foreground, var(--vscode-foreground));
    font-size: 12px;
}
.warn-banner {
    padding: 6px 12px;
    border-left: 3px solid #d97706;
    background: rgba(217, 119, 6, 0.16);
    color: var(--vscode-editor-foreground, var(--vscode-foreground));
    font-size: 12px;
}
`;
