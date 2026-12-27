import * as path from 'path';
import * as vscode from 'vscode';
import { toVsCodeRange, toVsCodeUri } from './commands';
import { LarkClient } from './language-server';
import { extensionLogger } from './logger';
import {
    ILarkImprovementPayload,
    ImprovementDismissalStore,
    LarkImprovementItem,
    LarkImprovementProvider
} from './providers/LarkImprovementProvider';
import {
    isStringOrRegexLiteral,
    suggestExtractedName,
    validateRuleName,
    validateTerminalName
} from './refactoring-helpers';
import { getLanguageInfo } from './settings';

export interface IExtractOverrideOptions {
    newName: string;
    replaceAll?: boolean;
    preview?: boolean;
}

export interface IExtractToFileOverrideOptions {
    targetUri: string | vscode.Uri;
    symbolNames?: string[];
    preview?: boolean;
}

export interface IConvertToTemplateOverrideOptions {
    templateName: string;
    ruleName?: string;
    preview?: boolean;
}

export interface IApplyImprovementOverrideOptions {
    newName?: string;
    preview?: boolean;
}

interface IExtractChoiceItem extends vscode.QuickPickItem {
    replaceAll: boolean;
    preview: boolean;
}

function getActiveLarkEditor(): vscode.TextEditor | undefined {
    const editor = vscode.window.activeTextEditor;
    const { id: languageId } = getLanguageInfo();
    if (!editor || editor.document.languageId !== languageId) {
        return undefined;
    }
    return editor;
}

export function cloneEditWithConfirmation(
    source: vscode.WorkspaceEdit,
    label: string,
    createFileUri?: vscode.Uri
): vscode.WorkspaceEdit {
    const annotated = new vscode.WorkspaceEdit();
    const metadata: vscode.WorkspaceEditEntryMetadata = {
        needsConfirmation: true,
        label
    };

    if (createFileUri) {
        annotated.createFile(createFileUri, { ignoreIfExists: true }, metadata);
    }

    for (const [uri, edits] of source.entries()) {
        for (const edit of edits) {
            annotated.replace(uri, edit.range, edit.newText, metadata);
        }
    }

    return annotated;
}

export async function applyRefactoringEdit(
    edit: vscode.WorkspaceEdit,
    options: { preview: boolean; label: string; createFileUri?: vscode.Uri }
): Promise<boolean> {
    const targetEdit = options.preview
        ? cloneEditWithConfirmation(edit, options.label, options.createFileUri)
        : edit;
    return await vscode.workspace.applyEdit(targetEdit, { isRefactoring: true });
}

async function promptExtractOptions(
    selectedText: string,
    kind: 'rule' | 'terminal'
): Promise<IExtractOverrideOptions | undefined> {
    const suggested = suggestExtractedName(selectedText, kind);
    const label = kind === 'rule' ? 'Rule' : 'Terminal';
    const newName = await vscode.window.showInputBox({
        prompt: `Enter a name for the extracted ${kind}`,
        value: suggested,
        validateInput: kind === 'rule' ? validateRuleName : validateTerminalName
    });
    if (!newName) {
        return undefined;
    }

    const isLiteral = isStringOrRegexLiteral(selectedText);
    const items: IExtractChoiceItem[] = [
        {
            label: 'Apply (this occurrence)',
            description: `Extract selection into ${label.toLowerCase()} "${newName.trim()}"`,
            replaceAll: false,
            preview: false
        }
    ];
    if (isLiteral) {
        items.push({
            label: 'Apply (replace all matching literals)',
            description: `Replace all occurrences of ${selectedText.trim()}`,
            replaceAll: true,
            preview: false
        });
    }
    items.push({
        label: 'Preview in Refactor Preview...',
        description: `Review changes before applying "${newName.trim()}"`,
        replaceAll: isLiteral && kind === 'terminal',
        preview: true
    });

    const picked = await vscode.window.showQuickPick(items, {
        placeHolder: `Choose how to apply Extract ${label}`
    });
    if (!picked) {
        return undefined;
    }

    return {
        newName: newName.trim(),
        replaceAll: picked.replaceAll,
        preview: picked.preview
    };
}

async function runExtractCommand(
    client: LarkClient,
    kind: 'rule' | 'terminal',
    onRefresh: () => Promise<void>,
    overrideOptions?: IExtractOverrideOptions
): Promise<boolean> {
    const editor = getActiveLarkEditor();
    if (!editor || editor.selection.isEmpty) {
        return false;
    }

    const selection = editor.selection;
    const selectedText = editor.document.getText(selection);
    const options = overrideOptions ?? (await promptExtractOptions(selectedText, kind));
    if (!options) {
        return false;
    }

    const action = kind === 'rule' ? 'extract_rule' : 'extract_terminal';
    const edit = await client.getRefactoringEdits(
        editor.document.uri.toString(),
        action,
        selection,
        {
            newName: options.newName,
            replaceAll: options.replaceAll ?? (kind === 'terminal' && isStringOrRegexLiteral(selectedText))
        }
    );
    if (!edit) {
        return false;
    }

    const applied = await applyRefactoringEdit(edit, {
        preview: options.preview ?? false,
        label: `Extract ${kind} '${options.newName}'`
    });
    if (applied) {
        await onRefresh();
    }
    return applied;
}

async function runExtractToFileCommand(
    client: LarkClient,
    onRefresh: () => Promise<void>,
    overrideOptions?: IExtractToFileOverrideOptions
): Promise<boolean> {
    const editor = getActiveLarkEditor();
    if (!editor) {
        return false;
    }

    let targetUri: vscode.Uri | undefined;
    if (overrideOptions?.targetUri) {
        targetUri = toVsCodeUri(overrideOptions.targetUri);
    } else {
        const defaultDir =
            editor.document.uri.scheme === 'file'
                ? vscode.Uri.file(path.dirname(editor.document.uri.fsPath))
                : undefined;
        targetUri = await vscode.window.showSaveDialog({
            defaultUri: defaultDir
                ? vscode.Uri.joinPath(defaultDir, 'extracted.lark')
                : undefined,
            filters: { 'Lark Grammar': ['lark'] },
            saveLabel: 'Extract to Grammar File'
        });
    }
    if (!targetUri) {
        return false;
    }

    const payloadOptions: Record<string, unknown> = {
        targetUri: targetUri.toString()
    };
    if (overrideOptions?.symbolNames && overrideOptions.symbolNames.length > 0) {
        payloadOptions.symbolNames = overrideOptions.symbolNames;
    }

    const edit = await client.getRefactoringEdits(
        editor.document.uri.toString(),
        'extract_to_file',
        editor.selection,
        payloadOptions
    );
    if (!edit) {
        return false;
    }

    const applied = await applyRefactoringEdit(edit, {
        preview: overrideOptions?.preview ?? false,
        label: `Extract rules to ${path.basename(targetUri.fsPath)}`,
        createFileUri: targetUri
    });
    if (applied) {
        await onRefresh();
    }
    return applied;
}

async function runConvertToTemplateCommand(
    client: LarkClient,
    onRefresh: () => Promise<void>,
    overrideOptions?: IConvertToTemplateOverrideOptions
): Promise<boolean> {
    const editor = getActiveLarkEditor();
    if (!editor) {
        return false;
    }

    let templateName = overrideOptions?.templateName;
    if (!templateName) {
        templateName = await vscode.window.showInputBox({
            prompt: 'Enter a name for the parameterized template',
            value: 'sep_list',
            validateInput: validateRuleName
        });
    }
    if (!templateName) {
        return false;
    }

    const payloadOptions: Record<string, unknown> = {
        templateName: templateName.trim()
    };
    if (overrideOptions?.ruleName) {
        payloadOptions.ruleName = overrideOptions.ruleName;
    }

    const edit = await client.getRefactoringEdits(
        editor.document.uri.toString(),
        'convert_to_template',
        editor.selection,
        payloadOptions
    );
    if (!edit) {
        return false;
    }

    const applied = await applyRefactoringEdit(edit, {
        preview: overrideOptions?.preview ?? false,
        label: `Convert to template '${templateName.trim()}'`
    });
    if (applied) {
        await onRefresh();
    }
    return applied;
}

function resolveImprovementArgs(
    arg1?: string | LarkImprovementItem,
    arg2?: ILarkImprovementPayload
): { uriStr: string; improvement: ILarkImprovementPayload } | undefined {
    if (arg1 instanceof LarkImprovementItem) {
        return { uriStr: arg1.documentUri, improvement: arg1.payload };
    }
    if (typeof arg1 === 'string' && arg2) {
        return { uriStr: arg1, improvement: arg2 };
    }
    return undefined;
}

async function runApplyImprovementCommand(
    client: LarkClient,
    onRefresh: () => Promise<void>,
    arg1?: string | LarkImprovementItem,
    arg2?: ILarkImprovementPayload,
    overrideOptions?: IApplyImprovementOverrideOptions
): Promise<boolean> {
    const resolved = resolveImprovementArgs(arg1, arg2);
    if (!resolved) {
        return false;
    }

    const { uriStr, improvement } = resolved;
    const options: Record<string, unknown> = { ...(improvement.actionArgs ?? {}) };

    if (improvement.action === 'extract_terminal') {
        let newName = overrideOptions?.newName;
        if (!newName) {
            const literalHint =
                typeof options.literal === 'string' ? options.literal : improvement.title;
            const suggested = suggestExtractedName(literalHint, 'terminal');
            newName = await vscode.window.showInputBox({
                prompt: `Enter a terminal name for "${improvement.title}"`,
                value: suggested,
                validateInput: validateTerminalName
            });
        }
        if (!newName) {
            return false;
        }
        options.newName = newName.trim();
    }

    if (improvement.action === 'convert_to_template' && overrideOptions?.newName) {
        options.templateName = overrideOptions.newName.trim();
    }

    const edit = await client.getRefactoringEdits(
        uriStr,
        improvement.action,
        toVsCodeRange(improvement.range),
        options
    );
    if (!edit) {
        return false;
    }

    const applied = await applyRefactoringEdit(edit, {
        preview: overrideOptions?.preview ?? false,
        label: improvement.title
    });
    if (applied) {
        await onRefresh();
    }
    return applied;
}

export function appendInteractiveCodeActions(
    range: vscode.Range,
    context: vscode.CodeActionContext,
    existing: Array<vscode.Command | vscode.CodeAction> | null | undefined,
    languageServerModule: string
): Array<vscode.Command | vscode.CodeAction> {
    const result = Array.isArray(existing) ? [...existing] : [];
    if (range.isEmpty) {
        return result;
    }

    const only = context.only;
    const allowsRefactor =
        only === undefined ||
        only.intersects(vscode.CodeActionKind.Refactor) ||
        only.intersects(vscode.CodeActionKind.RefactorExtract);
    if (!allowsRefactor) {
        return result;
    }

    const extractRule = new vscode.CodeAction(
        'Extract selection to rule (custom name)...',
        vscode.CodeActionKind.RefactorExtract
    );
    extractRule.command = {
        title: 'Extract Selection to Rule...',
        command: `${languageServerModule}.extractRule`
    };

    const extractTerminal = new vscode.CodeAction(
        'Extract selection to terminal (custom name)...',
        vscode.CodeActionKind.RefactorExtract
    );
    extractTerminal.command = {
        title: 'Extract Selection to Terminal...',
        command: `${languageServerModule}.extractTerminal`
    };

    const extractToFile = new vscode.CodeAction(
        'Extract rules to imported grammar file...',
        vscode.CodeActionKind.RefactorExtract
    );
    extractToFile.command = {
        title: 'Extract Rules to Imported Grammar File...',
        command: `${languageServerModule}.extractToFile`
    };

    result.push(extractRule, extractTerminal, extractToFile);
    return result;
}

export function registerRefactoringCommands(
    languageServerModule: string,
    client: LarkClient,
    improvementProvider: LarkImprovementProvider,
    dismissalStore: ImprovementDismissalStore,
    onRefresh: () => Promise<void>
): vscode.Disposable[] {
    return [
        vscode.commands.registerCommand(
            `${languageServerModule}.extractRule`,
            async (overrideOptions?: IExtractOverrideOptions) =>
                await runExtractCommand(client, 'rule', onRefresh, overrideOptions)
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.extractTerminal`,
            async (overrideOptions?: IExtractOverrideOptions) =>
                await runExtractCommand(client, 'terminal', onRefresh, overrideOptions)
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.extractToFile`,
            async (overrideOptions?: IExtractToFileOverrideOptions) =>
                await runExtractToFileCommand(client, onRefresh, overrideOptions)
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.convertToTemplate`,
            async (overrideOptions?: IConvertToTemplateOverrideOptions) =>
                await runConvertToTemplateCommand(client, onRefresh, overrideOptions)
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.applyImprovement`,
            async (
                arg1?: string | LarkImprovementItem,
                arg2?: ILarkImprovementPayload,
                overrideOptions?: IApplyImprovementOverrideOptions
            ) => await runApplyImprovementCommand(client, onRefresh, arg1, arg2, overrideOptions)
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.dismissImprovement`,
            async (arg1?: string | LarkImprovementItem, arg2?: ILarkImprovementPayload) => {
                const resolved = resolveImprovementArgs(arg1, arg2);
                if (!resolved) {
                    return;
                }
                await dismissalStore.dismiss(resolved.uriStr, resolved.improvement.id);
                improvementProvider.refilter();
                await client.syncServerConfiguration();
                extensionLogger.debug(
                    `Dismissed improvement "${resolved.improvement.id}" for ${resolved.uriStr}`
                );
            }
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.resetDismissedImprovements`,
            async (uri?: string | vscode.Uri) => {
                const targetUri =
                    uri !== undefined
                        ? toVsCodeUri(uri).toString()
                        : vscode.window.activeTextEditor?.document.uri.toString();
                await dismissalStore.reset(targetUri);
                improvementProvider.refilter();
                await client.syncServerConfiguration();
                await onRefresh();
            }
        )
    ];
}
