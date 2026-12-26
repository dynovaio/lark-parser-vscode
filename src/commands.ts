import * as vscode from 'vscode';
import { window } from 'vscode';
import { extensionLogger, extensionOutputChannel } from './logger';

export interface ISerializedPosition {
    line: number;
    character: number;
}

export interface ISerializedRange {
    start: ISerializedPosition;
    end: ISerializedPosition;
}

export interface ISerializedLocation {
    uri: string;
    range: ISerializedRange;
}

export function toVsCodePosition(pos: ISerializedPosition | vscode.Position): vscode.Position {
    if (pos instanceof vscode.Position) {
        return pos;
    }
    return new vscode.Position(pos.line, pos.character);
}

export function toVsCodeRange(range: ISerializedRange | vscode.Range): vscode.Range {
    if (range instanceof vscode.Range) {
        return range;
    }
    return new vscode.Range(toVsCodePosition(range.start), toVsCodePosition(range.end));
}

export function toVsCodeUri(target: string | vscode.Uri): vscode.Uri {
    if (target instanceof vscode.Uri) {
        return target;
    }
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) {
        return vscode.Uri.parse(target);
    }
    return vscode.Uri.file(target);
}

export function registerShowLogsCommand(languageServerModule: string): vscode.Disposable {
    return vscode.commands.registerCommand(`${languageServerModule}.showLogs`, () => {
        extensionOutputChannel.show();
    });
}

export function registerRestartCommand(
    languageServerModule: string,
    languageServerName: string,
    onRestart: () => Promise<boolean>
): vscode.Disposable {
    return vscode.commands.registerCommand(`${languageServerModule}.restart`, async () => {
        const enabled = vscode.workspace
            .getConfiguration('lark')
            .get<boolean>('server.enabled', true);

        if (!enabled) {
            vscode.window.showWarningMessage(
                `${languageServerName} Language Server is disabled in settings (lark.server.enabled).`
            );
            return;
        }

        extensionLogger.log(`Restarting the ${languageServerName} Language Server...`);
        const running = await onRestart();
        if (running) {
            vscode.window.showInformationMessage(`${languageServerName} Language Server restarted`);
        } else {
            vscode.window.showErrorMessage(
                `${languageServerName} Language Server failed to start. Check "Lark: Show Logs" for details.`
            );
        }
    });
}

export function registerRevealRangeCommand(languageServerModule: string): vscode.Disposable {
    return vscode.commands.registerCommand(
        `${languageServerModule}.revealRange`,
        async (
            document?: vscode.TextDocument,
            rawRange?: vscode.Range | ISerializedRange
        ): Promise<void> => {
            if (!document || !rawRange) {
                return;
            }

            const range = toVsCodeRange(rawRange);
            let editor = window.activeTextEditor;

            if (!editor || editor.document.uri.toString() !== document.uri.toString()) {
                editor = await window.showTextDocument(document, { preview: false });
            }

            editor.selection = new vscode.Selection(range.start, range.end);
            editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
        }
    );
}

export function registerShowReferencesCommand(languageServerModule: string): vscode.Disposable {
    return vscode.commands.registerCommand(
        `${languageServerModule}.showReferences`,
        async (
            rawUri?: string | vscode.Uri,
            rawPosition?: ISerializedPosition | vscode.Position,
            rawLocations?: Array<ISerializedLocation | vscode.Location>
        ): Promise<void> => {
            if (!rawUri || !rawPosition) {
                return;
            }

            const uri = toVsCodeUri(rawUri);
            const position = toVsCodePosition(rawPosition);
            const locations = (rawLocations ?? []).map((loc) =>
                loc instanceof vscode.Location
                    ? loc
                    : new vscode.Location(toVsCodeUri(loc.uri), toVsCodeRange(loc.range))
            );

            await vscode.commands.executeCommand(
                'editor.action.showReferences',
                uri,
                position,
                locations
            );
        }
    );
}

export function registerOpenImportedGrammarCommand(
    languageServerModule: string
): vscode.Disposable {
    return vscode.commands.registerCommand(
        `${languageServerModule}.openImportedGrammar`,
        async (
            rawTargetUri?: string | vscode.Uri,
            rawTargetRange?: ISerializedRange | vscode.Range
        ): Promise<void> => {
            if (!rawTargetUri) {
                return;
            }

            try {
                const targetUri = toVsCodeUri(rawTargetUri);
                const doc = await vscode.workspace.openTextDocument(targetUri);
                const editor = await window.showTextDocument(doc, { preview: true });

                if (rawTargetRange) {
                    const range = toVsCodeRange(rawTargetRange);
                    editor.selection = new vscode.Selection(range.start, range.end);
                    editor.revealRange(
                        range,
                        vscode.TextEditorRevealType.InCenterIfOutsideViewport
                    );
                }
            } catch (error) {
                extensionLogger.error(
                    `Failed to open imported grammar "${String(rawTargetUri)}": ${error}`
                );
            }
        }
    );
}
