import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { IDapEvent, IDapResponse } from '../debug/dapProtocol';
import { LarkDebugSession } from '../debug/LarkDebugSession';
import {
    LarkDebugConfigurationProvider,
    resolveWorkspaceInputFile
} from '../debug/LarkDebugConfigurationProvider';
import { LarkClient } from '../language-server';
import type { ILarkDebugSnapshot } from '../debug/types';

suite('Inline LALR(1) Debugger E2E', () => {
    let tmpDir: string;
    let grammarPath: string;
    let inputPath: string;

    setup(async () => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-e2e-debugger-'));
        grammarPath = path.join(tmpDir, 'arith.lark');
        inputPath = path.join(tmpDir, 'sample.txt');

        fs.writeFileSync(
            grammarPath,
            [
                'start: expr',
                'expr: term | expr "+" term -> add',
                'term: NUMBER',
                '%import common.NUMBER',
                '%import common.WS',
                '%ignore WS',
                ''
            ].join('\n'),
            'utf8'
        );
        fs.writeFileSync(inputPath, '1 + 2', 'utf8');

        const ext = vscode.extensions.getExtension('dynova.vscode-lark-parser');
        assert.ok(ext);
        if (!ext.isActive) {
            await ext.activate();
        }
    });

    teardown(async () => {
        await vscode.debug.stopDebugging();
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await vscode.commands.executeCommand('workbench.action.closeAllGroups');
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('validates workspace-relative inputFile and rejects traversal', () => {
        assert.strictEqual(resolveWorkspaceInputFile(tmpDir, 'sample.txt'), inputPath);
        assert.strictEqual(resolveWorkspaceInputFile(tmpDir, '../outside.txt'), undefined);
        assert.strictEqual(resolveWorkspaceInputFile(tmpDir, inputPath), undefined);
    });

    test('drives LarkDebugSession DAP lifecycle from initialize through stepping and stop', async () => {
        const pausedSnap: ILarkDebugSnapshot = {
            sessionId: 'mock-session',
            uri: vscode.Uri.file(grammarPath).toString(),
            startRule: 'start',
            lexer: 'contextual',
            status: 'paused',
            reason: 'entry',
            stepCount: 0,
            lastAction: null,
            lookaheadToken: {
                type: 'NUMBER',
                value: '1',
                range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
                startOffset: 0,
                endOffset: 1,
                grammarLocation: null
            },
            consumedTokens: [],
            stateStack: [{ stateId: 0, label: 'State 0', kernelItems: ['start -> • expr'], items: [] }],
            valueStack: [],
            accepts: ['NUMBER'],
            activeBreakpoints: [],
            resultTree: null,
            prettyText: null,
            error: null
        };
        const doneSnap: ILarkDebugSnapshot = {
            ...pausedSnap,
            status: 'completed',
            reason: 'eof',
            stepCount: 3,
            prettyText: 'start\n  add\n'
        };
        let stoppedId = '';

        const mockClient = {
            debugStart: async () => pausedSnap,
            debugStep: async () => doneSnap,
            debugStop: async (id: string) => {
                stoppedId = id;
                return { stopped: true, sessionId: id };
            }
        } as unknown as LarkClient;

        const session = new LarkDebugSession(mockClient, 'lark-parser', vscode.Uri.file(inputPath));
        const messages: Array<IDapResponse | IDapEvent> = [];
        session.onDidSendMessage((msg) => messages.push(msg as unknown as IDapResponse | IDapEvent));

        const send = (seq: number, command: string, args?: Record<string, unknown>) => {
            session.handleMessage({
                seq,
                type: 'request',
                command,
                arguments: args
            } as unknown as vscode.DebugProtocolMessage);
        };

        send(1, 'initialize');
        send(2, 'setBreakpoints', { source: { path: grammarPath }, breakpoints: [{ line: 2 }] });
        send(3, 'setFunctionBreakpoints', { breakpoints: [{ name: 'add' }] });
        send(4, 'launch', { grammar: grammarPath, input: '1 + 2', stopOnEntry: true });
        await new Promise((resolve) => setTimeout(resolve, 100));

        send(5, 'threads');
        send(6, 'stackTrace');
        send(7, 'scopes');
        await new Promise((resolve) => setTimeout(resolve, 50));

        const scopesResp = messages.find(
            (m): m is IDapResponse => m.type === 'response' && m.command === 'scopes'
        );
        assert.ok(scopesResp);
        const scopes = (scopesResp.body?.scopes ?? []) as Array<{ variablesReference: number }>;
        assert.strictEqual(scopes.length, 4);

        send(8, 'variables', { variablesReference: scopes[0].variablesReference });
        send(9, 'continue');
        await new Promise((resolve) => setTimeout(resolve, 100));

        assert.strictEqual(stoppedId, 'mock-session');
        assert.ok(messages.some((m) => m.type === 'event' && m.event === 'terminated'));
        session.dispose();
    });

    test('resolves debug configurations for inline input, inputFile, and user prompt', async () => {
        const ext = vscode.extensions.getExtension('dynova.vscode-lark-parser')!;
        const fakeState = new Map<string, unknown>();
        const fakeContext = {
            extensionPath: ext.extensionPath,
            workspaceState: {
                get: <T>(key: string, def: T): T => (fakeState.has(key) ? (fakeState.get(key) as T) : def),
                update: async (key: string, val: unknown) => {
                    fakeState.set(key, val);
                }
            }
        } as unknown as vscode.ExtensionContext;
        const mockClient = {
            debugStart: async () => undefined,
            debugStep: async () => undefined,
            debugState: async () => undefined,
            debugStop: async () => ({ stopped: true, sessionId: 's' })
        } as unknown as LarkClient;

        const provider = new LarkDebugConfigurationProvider(fakeContext, mockClient, 'lark-parser');
        const folder = { uri: vscode.Uri.file(tmpDir), name: 'tmp', index: 0 };

        // Inline input
        const inlineCfg = await provider.resolveDebugConfiguration(folder, {
            type: 'lark-debug',
            name: '',
            request: 'launch',
            grammar: grammarPath,
            input: '1 + 2'
        });
        assert.strictEqual(inlineCfg?.input, '1 + 2');
        assert.strictEqual(inlineCfg?.stopOnEntry, true);

        // Workspace-relative inputFile
        const fileCfg = await provider.resolveDebugConfiguration(folder, {
            type: 'lark-debug',
            name: 'From File',
            request: 'launch',
            grammar: grammarPath,
            inputFile: 'sample.txt'
        });
        assert.strictEqual(fileCfg?.input, '1 + 2');

        // Traversal inputFile rejected
        const badFileCfg = await provider.resolveDebugConfiguration(folder, {
            type: 'lark-debug',
            name: 'Bad File',
            request: 'launch',
            grammar: grammarPath,
            inputFile: '../escape.txt'
        });
        assert.strictEqual(badFileCfg, undefined);

        // Prompt fallback via InputBox
        const origInputBox = vscode.window.showInputBox;
        try {
            (vscode.window as { showInputBox: unknown }).showInputBox = async () => '9 + 9';
            const promptedCfg = await provider.resolveDebugConfiguration(folder, {
                type: 'lark-debug',
                name: 'Prompt',
                request: 'launch',
                grammar: grammarPath
            });
            assert.strictEqual(promptedCfg?.input, '9 + 9');
        } finally {
            vscode.window.showInputBox = origInputBox;
        }

        // Inline descriptor
        const desc = provider.createDebugAdapterDescriptor();
        assert.ok(desc instanceof vscode.DebugAdapterInlineImplementation);
    });

    test('handles stepIn, next, stepOut, stopOnEntry=false, and error snapshots in LarkDebugSession', async () => {
        const pausedSnap: ILarkDebugSnapshot = {
            sessionId: 's2',
            uri: vscode.Uri.file(grammarPath).toString(),
            startRule: 'start',
            lexer: 'contextual',
            status: 'paused',
            reason: 'step',
            stepCount: 1,
            lastAction: null,
            lookaheadToken: {
                type: 'NUMBER',
                value: '1',
                range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
                startOffset: 0,
                endOffset: 1,
                grammarLocation: null
            },
            consumedTokens: [],
            stateStack: [],
            valueStack: [],
            accepts: [],
            activeBreakpoints: [],
            resultTree: null,
            prettyText: null,
            error: null
        };
        const errSnap: ILarkDebugSnapshot = {
            ...pausedSnap,
            status: 'error',
            reason: 'error',
            error: {
                kind: 'grammar_error',
                message: 'LALR conflict',
                line: 0,
                character: 0,
                offset: 0,
                length: 1,
                expected: [],
                unexpected: null,
                context: ''
            }
        };
        let stepCount = 0;
        const mockClient = {
            debugStart: async () => pausedSnap,
            debugStep: async () => (++stepCount >= 4 ? errSnap : pausedSnap),
            debugStop: async (id: string) => ({ stopped: true, sessionId: id })
        } as unknown as LarkClient;

        const session = new LarkDebugSession(mockClient, 'lark-parser', vscode.Uri.file(inputPath));
        const events: IDapEvent[] = [];
        session.onDidSendMessage((m) => {
            const msg = m as unknown as IDapEvent;
            if (msg.type === 'event') {
                events.push(msg);
            }
        });
        const send = (seq: number, command: string, args?: Record<string, unknown>) => {
            session.handleMessage({ seq, type: 'request', command, arguments: args } as unknown as vscode.DebugProtocolMessage);
        };

        send(1, 'launch', { grammar: grammarPath, input: '1', stopOnEntry: false });
        await new Promise((resolve) => setTimeout(resolve, 60));
        send(2, 'stepIn');
        send(3, 'next');
        send(4, 'stepOut');
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.ok(events.some((e) => e.event === 'terminated'));
        session.dispose();
    });

    test('covers debugGrammar command, error responses, and lookahead token decoration', async () => {
        const inputDoc = await vscode.workspace.openTextDocument(inputPath);
        await vscode.window.showTextDocument(inputDoc);

        const failClient = {
            debugStart: async () => undefined,
            debugStep: async () => undefined,
            debugStop: async (id: string) => ({ stopped: true, sessionId: id })
        } as unknown as LarkClient;
        const stoppedClient = new LarkClient(
            { extensionPath: vscode.extensions.getExtension('dynova.vscode-lark-parser')!.extensionPath } as vscode.ExtensionContext,
            undefined as never,
            {},
            undefined as never,
            undefined as never
        );
        assert.strictEqual(await stoppedClient.debugStart('file:///a.lark', { input: '1' }), undefined);
        assert.strictEqual(await stoppedClient.debugStep('s', 'micro'), undefined);
        assert.strictEqual(await stoppedClient.debugState('s'), undefined);
        assert.strictEqual(await stoppedClient.debugStop('s'), undefined);
        stoppedClient.dispose();
        const failSession = new LarkDebugSession(failClient, 'lark-parser', inputDoc.uri);
        const failMsgs: Array<IDapResponse | IDapEvent> = [];
        failSession.onDidSendMessage((m) => failMsgs.push(m as unknown as IDapResponse | IDapEvent));
        failSession.handleMessage({ seq: 1, type: 'request', command: 'launch', arguments: {} } as unknown as vscode.DebugProtocolMessage);
        failSession.handleMessage({ seq: 2, type: 'request', command: 'launch', arguments: { grammar: grammarPath } } as unknown as vscode.DebugProtocolMessage);
        failSession.handleMessage({ seq: 3, type: 'request', command: 'unknownCmd' } as unknown as vscode.DebugProtocolMessage);
        failSession.handleMessage({ seq: 4, type: 'request', command: 'terminate' } as unknown as vscode.DebugProtocolMessage);
        await new Promise((resolve) => setTimeout(resolve, 60));
        assert.ok(failMsgs.some((m) => m.type === 'response' && m.success === false));
        failSession.dispose();

        // Exercise lark-parser.debugGrammar command handler directly with stubbed startDebugging
        const origStart = vscode.debug.startDebugging;
        try {
            let capturedCfg: vscode.DebugConfiguration | undefined;
            (vscode.debug as { startDebugging: unknown }).startDebugging = async (
                _folder: vscode.WorkspaceFolder | undefined,
                cfg: vscode.DebugConfiguration
            ) => {
                capturedCfg = cfg;
                return true;
            };
            const started = await vscode.commands.executeCommand<boolean>(
                'lark-parser.debugGrammar',
                vscode.Uri.file(grammarPath),
                'start'
            );
            assert.strictEqual(started, true);
            assert.strictEqual(capturedCfg?.startRule, 'start');
        } finally {
            vscode.debug.startDebugging = origStart;
        }
    });
});
