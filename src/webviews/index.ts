import * as vscode from 'vscode';
import { LarkClient } from '../language-server';
import { LarkRule } from '../providers/LarkRuleProvider';
import { GraphPanel } from './GraphPanel';
import { PlaygroundPanel } from './PlaygroundPanel';
import { RailroadDiagramPanel } from './RailroadDiagramPanel';
import { SentenceGeneratorPanel } from './SentenceGeneratorPanel';

function resolveRuleArgument(arg: unknown): string | undefined {
    if (typeof arg === 'string' && arg.trim()) {
        return arg.trim();
    }
    if (arg instanceof LarkRule && typeof arg.label === 'string') {
        return arg.label;
    }
    return undefined;
}

function resolveUriArgument(arg: unknown): string | vscode.Uri | undefined {
    if (arg instanceof vscode.Uri) {
        return arg;
    }
    if (typeof arg === 'string' && arg.startsWith('file:')) {
        return arg;
    }
    return undefined;
}

export function registerWebviewCommands(
    context: vscode.ExtensionContext,
    languageServerModule: string,
    client: LarkClient,
    onTestCaseSaved?: (grammarUri: vscode.Uri) => void
): vscode.Disposable[] {
    return [
        vscode.commands.registerCommand(
            `${languageServerModule}.showRailroadRule`,
            (firstArg?: unknown, secondArg?: unknown) => {
                const uri = resolveUriArgument(firstArg);
                const ruleName = resolveRuleArgument(secondArg) ?? (uri ? undefined : resolveRuleArgument(firstArg));
                return RailroadDiagramPanel.show(
                    context.extensionUri,
                    client,
                    'single',
                    uri,
                    ruleName
                );
            }
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.showRailroadAll`,
            (uriArg?: unknown) => RailroadDiagramPanel.show(context.extensionUri, client, 'all', resolveUriArgument(uriArg))
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.showDependencyGraph`,
            (uriArg?: unknown) => GraphPanel.show(context, client, 'dependency', resolveUriArgument(uriArg))
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.showLalrGraph`,
            (uriArg?: unknown) => GraphPanel.show(context, client, 'lalr', resolveUriArgument(uriArg))
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.openPlayground`,
            (firstArg?: unknown, secondArg?: unknown, thirdArg?: unknown) => {
                const uri = resolveUriArgument(firstArg);
                const ruleName = resolveRuleArgument(secondArg) ?? (uri ? undefined : resolveRuleArgument(firstArg));
                const initialInput = typeof thirdArg === 'string' ? thirdArg : undefined;
                return PlaygroundPanel.show(context.extensionUri, client, uri, ruleName, initialInput, onTestCaseSaved);
            }
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.generateSentences`,
            (firstArg?: unknown, secondArg?: unknown) => {
                const uri = resolveUriArgument(firstArg);
                const ruleName = resolveRuleArgument(secondArg) ?? (uri ? undefined : resolveRuleArgument(firstArg));
                return SentenceGeneratorPanel.show(context.extensionUri, client, uri, ruleName, onTestCaseSaved);
            }
        )
    ];
}
