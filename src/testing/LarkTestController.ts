import * as path from 'path';
import * as vscode from 'vscode';
import { LarkClient } from '../language-server';
import { deleteTestCase, listTestCaseFiles, loadTestCases, sanitizeGrammarKey } from '../visualization/testCaseStore';
import type { ILarkParsePreviewResponse, ILarkSavedTestCase } from '../visualization/types';
import { PlaygroundPanel } from '../webviews/PlaygroundPanel';

export const LARK_TEST_CONTROLLER_ID = 'lark-parser-tests';

interface ITestItemMeta {
    workspaceRoot: string;
    grammarUri: vscode.Uri;
    grammarKey: string;
    testCase?: ILarkSavedTestCase;
}

function buildFailureMessage(tc: ILarkSavedTestCase, res: ILarkParsePreviewResponse | undefined): string {
    const expectedOk = tc.expectedOk ?? true;
    if (!res) {
        return 'Language server returned no parse preview response.';
    }
    if (expectedOk && !res.ok) {
        const err = res.error;
        if (!err) {
            return 'Expected valid parse, but parsing failed.';
        }
        const expected = err.expected?.length ? ` (Expected: ${err.expected.join(', ')})` : '';
        return `Line ${err.line + 1}, Col ${err.character + 1}: ${err.message}${expected}`;
    }
    return 'Expected parse error, but input parsed successfully.';
}

async function waitForPreview(
    client: LarkClient,
    grammarUri: vscode.Uri,
    tc: ILarkSavedTestCase,
    wasAlreadyOpen: boolean
): Promise<ILarkParsePreviewResponse | undefined> {
    const attempts = wasAlreadyOpen ? 1 : 4;
    for (let i = 0; i < attempts; i++) {
        const res = await client.getParsePreview(grammarUri.toString(), {
            inputText: tc.input,
            startRule: tc.startRule,
            parser: tc.parser,
            lexer: tc.lexer,
            ambiguity: tc.ambiguity,
            keepAllTokens: tc.keepAllTokens,
            maybePlaceholders: tc.maybePlaceholders
        });
        if (res !== undefined) {
            return res;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return undefined;
}

export class LarkTestController implements vscode.Disposable {
    public readonly controller: vscode.TestController;
    private readonly meta = new WeakMap<vscode.TestItem, ITestItemMeta>();
    private readonly disposables: vscode.Disposable[] = [];

    constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly client: LarkClient,
        controllerId: string = LARK_TEST_CONTROLLER_ID
    ) {
        this.controller = vscode.tests.createTestController(controllerId, 'Lark Grammar Tests');
        this.controller.refreshHandler = () => this.refreshAll();
        this.controller.createRunProfile(
            'Run Lark Grammar Tests',
            vscode.TestRunProfileKind.Run,
            (request, token) => this.runTests(request, token),
            true
        );
        const watcher = vscode.workspace.createFileSystemWatcher('**/.vscode/lark-tests/*.json');
        this.disposables.push(
            this.controller,
            watcher,
            watcher.onDidCreate(() => void this.refreshAll()),
            watcher.onDidChange(() => void this.refreshAll()),
            watcher.onDidDelete(() => void this.refreshAll())
        );
    }

    public async refreshAll(): Promise<void> {
        const folders = vscode.workspace.workspaceFolders ?? [];
        const seenSuiteIds = new Set<string>();
        for (const folder of folders) {
            await this.loadFolderSuites(folder.uri.fsPath, seenSuiteIds);
        }
        this.controller.items.forEach((item) => {
            if (!seenSuiteIds.has(item.id)) {
                this.controller.items.delete(item.id);
            }
        });
    }

    public refreshGrammar(grammarUri: vscode.Uri): void {
        const folder = vscode.workspace.getWorkspaceFolder(grammarUri) ?? vscode.workspace.workspaceFolders?.[0];
        if (!folder) {
            return;
        }
        this.syncGrammarSuite(folder.uri.fsPath, grammarUri);
    }

    public getCaseItem(grammarUri: vscode.Uri, testCaseId: string): vscode.TestItem | undefined {
        const suite = this.controller.items.get(`grammar:${grammarUri.toString()}`);
        return suite?.children.get(`case:${grammarUri.toString()}:${testCaseId}`);
    }

    public openInPlayground(item: vscode.TestItem | undefined): PlaygroundPanel | undefined {
        const data = item ? this.meta.get(item) : undefined;
        if (!data?.testCase) {
            return undefined;
        }
        const tc = data.testCase;
        const panel = PlaygroundPanel.show(this.extensionUri, this.client, data.grammarUri, tc.startRule, tc.input);
        void panel.applyTestCase(tc);
        return panel;
    }

    public async debugCaseItem(item: vscode.TestItem | undefined): Promise<boolean> {
        const data = item ? this.meta.get(item) : undefined;
        const tc = data?.testCase;
        if (!data || !tc) {
            return false;
        }
        const folder = vscode.workspace.getWorkspaceFolder(data.grammarUri);
        return vscode.debug.startDebugging(folder, {
            type: 'lark-debug',
            name: `Debug: ${tc.name}`,
            request: 'launch',
            grammar: data.grammarUri.fsPath,
            input: tc.input,
            startRule: tc.startRule,
            lexer: tc.lexer === 'basic' ? 'basic' : 'contextual',
            keepAllTokens: tc.keepAllTokens,
            stopOnEntry: true
        });
    }

    public deleteCaseItem(item: vscode.TestItem | undefined): boolean {
        const data = item ? this.meta.get(item) : undefined;
        if (!data?.testCase) {
            return false;
        }
        deleteTestCase(data.workspaceRoot, data.grammarUri.fsPath, data.testCase.id);
        this.syncGrammarSuite(data.workspaceRoot, data.grammarUri);
        return true;
    }

    public async runTests(request: vscode.TestRunRequest, token: vscode.CancellationToken): Promise<void> {
        const run = this.controller.createTestRun(request);
        const queue = this.collectTargetCases(request);
        try {
            for (const item of queue) {
                if (token.isCancellationRequested) {
                    run.skipped(item);
                    continue;
                }
                await this.executeCase(run, item);
            }
        } finally {
            run.end();
        }
    }

    private async loadFolderSuites(workspaceRoot: string, seenIds: Set<string>): Promise<void> {
        const keys = new Set(listTestCaseFiles(workspaceRoot));
        if (keys.size === 0) {
            return;
        }
        const larkFiles = await vscode.workspace.findFiles(
            new vscode.RelativePattern(workspaceRoot, '**/*.lark'),
            '**/node_modules/**'
        );
        for (const uri of larkFiles) {
            if (!keys.has(sanitizeGrammarKey(uri.fsPath))) {
                continue;
            }
            const id = this.syncGrammarSuite(workspaceRoot, uri);
            if (id) {
                seenIds.add(id);
            }
        }
    }

    private syncGrammarSuite(workspaceRoot: string, grammarUri: vscode.Uri): string | undefined {
        const suiteId = `grammar:${grammarUri.toString()}`;
        const cases = loadTestCases(workspaceRoot, grammarUri.fsPath);
        if (cases.length === 0) {
            this.controller.items.delete(suiteId);
            return undefined;
        }
        const grammarKey = sanitizeGrammarKey(grammarUri.fsPath);
        const suite = this.controller.createTestItem(suiteId, path.basename(grammarUri.fsPath), grammarUri);
        this.meta.set(suite, { workspaceRoot, grammarUri, grammarKey });
        const children: vscode.TestItem[] = [];
        for (const tc of cases) {
            const caseId = `case:${grammarUri.toString()}:${tc.id}`;
            const child = this.controller.createTestItem(caseId, tc.name, grammarUri);
            child.description = `${tc.startRule} · ${tc.parser}`;
            this.meta.set(child, { workspaceRoot, grammarUri, grammarKey, testCase: tc });
            children.push(child);
        }
        suite.children.replace(children);
        this.controller.items.add(suite);
        return suiteId;
    }

    private collectTargetCases(request: vscode.TestRunRequest): vscode.TestItem[] {
        const exclude = new Set(request.exclude ?? []);
        const roots: vscode.TestItem[] = [];
        if (request.include) {
            roots.push(...request.include);
        } else {
            this.controller.items.forEach((item) => roots.push(item));
        }
        const result: vscode.TestItem[] = [];
        const visit = (item: vscode.TestItem): void => {
            if (exclude.has(item)) {
                return;
            }
            const data = this.meta.get(item);
            if (data?.testCase) {
                result.push(item);
                return;
            }
            item.children.forEach((child) => visit(child));
        };
        roots.forEach(visit);
        return result;
    }

    private async executeCase(run: vscode.TestRun, item: vscode.TestItem): Promise<void> {
        const data = this.meta.get(item);
        const tc = data?.testCase;
        if (!data || !tc) {
            return;
        }
        run.started(item);
        const start = Date.now();
        const wasOpen = vscode.workspace.textDocuments.some((d) => d.uri.toString() === data.grammarUri.toString());
        if (!wasOpen) {
            await vscode.workspace.openTextDocument(data.grammarUri);
        }
        const res = await waitForPreview(this.client, data.grammarUri, tc, wasOpen);
        const duration = Date.now() - start;
        if (Boolean(res?.ok) === (tc.expectedOk ?? true)) {
            run.passed(item, duration);
        } else {
            run.failed(item, new vscode.TestMessage(buildFailureMessage(tc, res)), duration);
        }
    }

    public dispose(): void {
        for (const d of this.disposables) {
            d.dispose();
        }
        this.disposables.length = 0;
    }
}

export function registerLarkTestController(
    context: vscode.ExtensionContext,
    languageServerModule: string,
    client: LarkClient
): { controller: LarkTestController; disposables: vscode.Disposable[] } {
    const controller = new LarkTestController(context.extensionUri, client);
    void controller.refreshAll();
    const disposables: vscode.Disposable[] = [
        controller,
        vscode.commands.registerCommand(
            `${languageServerModule}.openTestCaseInPlayground`,
            (item?: vscode.TestItem) => controller.openInPlayground(item)
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.debugTestCase`,
            (item?: vscode.TestItem) => controller.debugCaseItem(item)
        ),
        vscode.commands.registerCommand(
            `${languageServerModule}.deleteTestCase`,
            (item?: vscode.TestItem) => controller.deleteCaseItem(item)
        )
    ];
    return { controller, disposables };
}
