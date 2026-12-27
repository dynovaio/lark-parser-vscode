import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { IDapEvent, IDapResponse } from '../debug/dapProtocol';
import { LarkDebugConfigurationProvider, resolveWorkspaceInputFile } from '../debug/LarkDebugConfigurationProvider';
import { LarkDebugSession } from '../debug/LarkDebugSession';
import type { ILarkDebugSnapshot } from '../debug/types';
import { LarkClient } from '../language-server';

function makeSnapshot(grammarUri: string, overrides?: Partial<ILarkDebugSnapshot>): ILarkDebugSnapshot {
    return {
        sessionId: 'mock-session',
        uri: grammarUri,
        startRule: 'start',
        lexer: 'contextual',
        status: 'paused',
        reason: 'entry',
        stepCount: 0,
        lastAction: null,
        lookaheadToken: { type: 'NUMBER', value: '1', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, startOffset: 0, endOffset: 1, grammarLocation: null },
        consumedTokens: [],
        stateStack: [{ stateId: 0, label: 'State 0', kernelItems: ['start -> • expr'], items: [] }],
        valueStack: [],
        accepts: ['NUMBER'],
        activeBreakpoints: [],
        resultTree: null,
        prettyText: null,
        error: null,
        ...overrides
    };
}

suite('Inline LALR(1) Debugger E2E', () => {
    let tmpDir: string;
    let grammarPath: string;
    let inputPath: string;

    setup(async () => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-e2e-debugger-'));
        grammarPath = path.join(tmpDir, 'arith.lark');
        inputPath = path.join(tmpDir, 'sample.txt');
        fs.writeFileSync(grammarPath, 'start: expr\nexpr: term | expr "+" term -> add\nterm: NUMBER\n%import common.NUMBER\n%import common.WS\n%ignore WS\n', 'utf8');
        fs.writeFileSync(inputPath, '1 + 2', 'utf8');
        const ext = vscode.extensions.getExtension('dynova.vscode-lark-parser')!;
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

    test('validates workspace-relative inputFile and rejects traversal, dirs, and missing files', () => {
        assert.strictEqual(resolveWorkspaceInputFile(tmpDir, 'sample.txt'), inputPath);
        assert.strictEqual(resolveWorkspaceInputFile(tmpDir, '../outside.txt'), undefined);
        assert.strictEqual(resolveWorkspaceInputFile(tmpDir, inputPath), undefined);
        assert.strictEqual(resolveWorkspaceInputFile(tmpDir, 'missing.txt'), undefined);
        const dirPath = path.join(tmpDir, 'subdir');
        fs.mkdirSync(dirPath);
        assert.strictEqual(resolveWorkspaceInputFile(tmpDir, 'subdir'), undefined);
    });

    test('drives LarkDebugSession lifecycle, live breakpoint sync, and completion', async () => {
        const uri = vscode.Uri.file(grammarPath).toString();
        const paused = makeSnapshot(uri);
        const done = makeSnapshot(uri, { status: 'completed', reason: 'eof', stepCount: 3, prettyText: 'start\n  add\n' });
        let stoppedId = '';
        let syncedCount = 0;
        const mockClient = {
            debugStart: async () => paused,
            debugStep: async () => done,
            debugState: async () => {
                syncedCount++;
                return paused;
            },
            debugStop: async (id: string) => {
                stoppedId = id;
                return { stopped: true, sessionId: id };
            }
        } as unknown as LarkClient;
        const session = new LarkDebugSession(mockClient, 'lark-parser', vscode.Uri.file(inputPath));
        const messages: Array<IDapResponse | IDapEvent> = [];
        session.onDidSendMessage((m) => messages.push(m as unknown as IDapResponse | IDapEvent));
        const send = (seq: number, command: string, args?: Record<string, unknown>) =>
            session.handleMessage({ seq, type: 'request', command, arguments: args } as unknown as vscode.DebugProtocolMessage);
        send(1, 'initialize');
        send(2, 'launch', { grammar: grammarPath, input: '1 + 2', stopOnEntry: true });
        await new Promise((r) => setTimeout(r, 80));
        send(3, 'setBreakpoints', { source: { path: grammarPath }, breakpoints: [{ line: 2 }] });
        send(4, 'setFunctionBreakpoints', { breakpoints: [{ name: 'add' }] });
        send(5, 'threads');
        send(6, 'stackTrace');
        send(7, 'scopes');
        await new Promise((r) => setTimeout(r, 40));
        const scopesResp = messages.find((m): m is IDapResponse => m.type === 'response' && m.command === 'scopes')!;
        const ref = ((scopesResp.body?.scopes ?? []) as Array<{ variablesReference: number }>)[0].variablesReference;
        send(8, 'variables', { variablesReference: ref });
        send(9, 'continue');
        await new Promise((r) => setTimeout(r, 80));
        assert.strictEqual(syncedCount, 2);
        assert.strictEqual(stoppedId, 'mock-session');
        assert.ok(messages.some((m) => m.type === 'event' && m.event === 'terminated'));
        session.dispose();
    });

    test('handles stepIn, next, stepOut, stopOnEntry=false, and error snapshots', async () => {
        const uri = vscode.Uri.file(grammarPath).toString();
        const paused = makeSnapshot(uri, { sessionId: 's2', reason: 'step', stepCount: 1 });
        const errSnap = makeSnapshot(uri, {
            sessionId: 's2',
            status: 'error',
            reason: 'error',
            error: { kind: 'grammar_error', message: 'LALR conflict', line: 0, character: 0, offset: 0, length: 1, expected: [], unexpected: null, context: '' }
        });
        let stepCount = 0;
        const mockClient = { debugStart: async () => paused, debugStep: async () => (++stepCount >= 4 ? errSnap : paused), debugStop: async (id: string) => ({ stopped: true, sessionId: id }) } as unknown as LarkClient;
        const origErr = vscode.window.showErrorMessage;
        (vscode.window as { showErrorMessage: unknown }).showErrorMessage = async () => undefined;
        try {
            const session = new LarkDebugSession(mockClient, 'lark-parser');
            const events: IDapEvent[] = [];
            session.onDidSendMessage((m) => {
                if ((m as unknown as IDapEvent).type === 'event') {
                    events.push(m as unknown as IDapEvent);
                }
            });
            const send = (seq: number, command: string, args?: Record<string, unknown>) =>
                session.handleMessage({ seq, type: 'request', command, arguments: args } as unknown as vscode.DebugProtocolMessage);
            send(1, 'launch', { grammar: grammarPath, input: '1', stopOnEntry: false });
            await new Promise((r) => setTimeout(r, 50));
            send(2, 'stepIn');
            send(3, 'next');
            send(4, 'stepOut');
            await new Promise((r) => setTimeout(r, 80));
            assert.ok(events.some((e) => e.event === 'terminated'));
            session.dispose();
        } finally {
            vscode.window.showErrorMessage = origErr;
        }
    });

    test('resolves debug configurations for active editor, inputFile, and user prompt', async () => {
        const ext = vscode.extensions.getExtension('dynova.vscode-lark-parser')!;
        const fakeState = new Map<string, unknown>();
        const fakeCtx = { extensionPath: ext.extensionPath, workspaceState: { get: <T>(k: string, d: T): T => (fakeState.has(k) ? (fakeState.get(k) as T) : d), update: async (k: string, v: unknown) => { fakeState.set(k, v); } } } as unknown as vscode.ExtensionContext;
        const mockClient = { debugStart: async () => undefined, debugStep: async () => undefined, debugState: async () => undefined, debugStop: async () => ({ stopped: true, sessionId: 's' }) } as unknown as LarkClient;
        const provider = new LarkDebugConfigurationProvider(fakeCtx, mockClient, 'lark-parser');
        const folder = { uri: vscode.Uri.file(tmpDir), name: 'tmp', index: 0 };
        const doc = await vscode.workspace.openTextDocument(grammarPath);
        await vscode.window.showTextDocument(doc);
        assert.strictEqual((await provider.resolveDebugConfiguration(folder, { type: 'lark-debug', name: '', request: 'launch', input: '1 + 2' }))?.grammar, grammarPath);
        assert.strictEqual((await provider.resolveDebugConfiguration(folder, { type: 'lark-debug', name: 'F', request: 'launch', grammar: grammarPath, inputFile: 'sample.txt' }))?.input, '1 + 2');
        assert.strictEqual(await provider.resolveDebugConfiguration(folder, { type: 'lark-debug', name: 'B', request: 'launch', grammar: grammarPath, inputFile: '../escape.txt' }), undefined);
        const origIb = vscode.window.showInputBox;
        try {
            (vscode.window as { showInputBox: unknown }).showInputBox = async () => '9 + 9';
            assert.strictEqual((await provider.resolveDebugConfiguration(folder, { type: 'lark-debug', name: 'P', request: 'launch', grammar: grammarPath }))?.input, '9 + 9');
        } finally {
            vscode.window.showInputBox = origIb;
        }
        assert.ok(provider.createDebugAdapterDescriptor() instanceof vscode.DebugAdapterInlineImplementation);
    });

    test('covers debugGrammar command, error responses, and stopped LarkClient debug methods', async () => {
        const stoppedClient = new LarkClient({ extensionPath: vscode.extensions.getExtension('dynova.vscode-lark-parser')!.extensionPath } as vscode.ExtensionContext, undefined as never, {}, undefined as never, undefined as never);
        assert.strictEqual(await stoppedClient.debugStart('file:///a.lark', { input: '1' }), undefined);
        assert.strictEqual(await stoppedClient.debugStep('s', 'micro'), undefined);
        assert.strictEqual(await stoppedClient.debugState('s'), undefined);
        assert.strictEqual(await stoppedClient.debugStop('s'), undefined);
        stoppedClient.dispose();
        const failClient = { debugStart: async () => undefined, debugStep: async () => undefined, debugStop: async (id: string) => ({ stopped: true, sessionId: id }) } as unknown as LarkClient;
        const inputDoc = await vscode.workspace.openTextDocument(inputPath);
        await vscode.window.showTextDocument(inputDoc);
        const failSession = new LarkDebugSession(failClient, 'lark-parser', inputDoc.uri);
        const failMsgs: Array<IDapResponse | IDapEvent> = [];
        failSession.onDidSendMessage((m) => failMsgs.push(m as unknown as IDapResponse | IDapEvent));
        failSession.handleMessage({ seq: 1, type: 'request', command: 'continue' } as unknown as vscode.DebugProtocolMessage);
        failSession.handleMessage({ seq: 2, type: 'request', command: 'launch', arguments: {} } as unknown as vscode.DebugProtocolMessage);
        failSession.handleMessage({ seq: 3, type: 'request', command: 'launch', arguments: { grammar: grammarPath } } as unknown as vscode.DebugProtocolMessage);
        failSession.handleMessage({ seq: 4, type: 'request', command: 'unknownCmd' } as unknown as vscode.DebugProtocolMessage);
        failSession.handleMessage({ seq: 5, type: 'request', command: 'terminate' } as unknown as vscode.DebugProtocolMessage);
        await new Promise((r) => setTimeout(r, 60));
        assert.ok(failMsgs.some((m) => m.type === 'response' && m.success === false));
        failSession.dispose();
        const origStart = vscode.debug.startDebugging;
        try {
            (vscode.debug as { startDebugging: unknown }).startDebugging = async () => true;
            assert.strictEqual(await vscode.commands.executeCommand<boolean>('lark-parser.debugGrammar'), false);
            assert.strictEqual(await vscode.commands.executeCommand<boolean>('lark-parser.debugGrammar', vscode.Uri.file(grammarPath), 'start'), true);
        } finally {
            vscode.debug.startDebugging = origStart;
        }
    });
});
