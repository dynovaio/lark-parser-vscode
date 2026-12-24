import * as vscode from 'vscode';
import { window } from 'vscode';
import { extensionLogger, extensionOutputChannel } from './logger';

export function registerShowLogsCommand(languageServerModule: string) {
    return vscode.commands.registerCommand(`${languageServerModule}.showLogs`, () => {
        extensionOutputChannel.show();
    });
}

export function registerRestartCommand(
    languageServerModule: string,
    languageServerName: string,
    onRestart: () => Promise<boolean>
) {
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

export function registerRevealRangeCommand(languageServerModule: string) {
    return vscode.commands.registerCommand(
        `${languageServerModule}.revealRange`,
        (document: vscode.TextDocument, range: vscode.Range) => {
            if (window.activeTextEditor) {
                const activeDocument = window.activeTextEditor.document;
                if (activeDocument.uri.toString() === document.uri.toString()) {
                    window.activeTextEditor.selection = new vscode.Selection(
                        range.start,
                        range.end
                    );
                    window.activeTextEditor.revealRange(
                        range,
                        vscode.TextEditorRevealType.InCenterIfOutsideViewport
                    );
                }
            }
        }
    );
}
