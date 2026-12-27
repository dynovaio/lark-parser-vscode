import * as path from 'path';
import * as vscode from 'vscode';
import { LarkClient } from '../language-server';
import {
    IDapRequest,
    makeDapErrorResponse,
    makeDapEvent,
    makeDapResponse
} from './dapProtocol';
import {
    buildStackFrames,
    convertDapBreakpointsToLsp,
    formatStepConsoleLine,
    VariableHandleRegistry
} from './debugStateMapper';
import type {
    ILarkDebugSnapshot,
    LarkDebugGranularity
} from './types';

const THREAD_ID = 1;

interface IParsedLaunchArgs {
    grammar: string;
    input: string;
    startRule?: string;
    lexer: 'contextual' | 'basic' | 'auto';
    keepAllTokens: boolean;
    stopOnEntry: boolean;
}

function parseLaunchArgs(args: Record<string, unknown>): IParsedLaunchArgs {
    const lexerRaw = args.lexer;
    const lexer: 'contextual' | 'basic' | 'auto' =
        lexerRaw === 'basic' || lexerRaw === 'auto' ? lexerRaw : 'contextual';
    return {
        grammar: typeof args.grammar === 'string' ? args.grammar : '',
        input: typeof args.input === 'string' ? args.input : '',
        startRule: typeof args.startRule === 'string' ? args.startRule : undefined,
        lexer,
        keepAllTokens: Boolean(args.keepAllTokens),
        stopOnEntry: args.stopOnEntry !== false
    };
}

export class LarkDebugSession implements vscode.DebugAdapter {
    private readonly sendMessageEmitter = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
    public readonly onDidSendMessage: vscode.Event<vscode.DebugProtocolMessage> =
        this.sendMessageEmitter.event;

    private seq = 1;
    private sessionId: string | undefined;
    private grammarPath = '';
    private lastSnapshot: ILarkDebugSnapshot | undefined;
    private readonly breakpointsByUri = new Map<string, number[]>();
    private functionBreakpoints: string[] = [];
    private readonly variables = new VariableHandleRegistry();
    private readonly tokenDecoration: vscode.TextEditorDecorationType;
    private readonly inputDocumentUri?: vscode.Uri;

    constructor(
        private readonly client: LarkClient,
        private readonly languageServerModule: string,
        inputDocumentUri?: vscode.Uri
    ) {
        this.inputDocumentUri = inputDocumentUri;
        this.tokenDecoration = vscode.window.createTextEditorDecorationType({
            backgroundColor: new vscode.ThemeColor('editor.stackFrameHighlightBackground'),
            isWholeLine: false
        });
    }

    public handleMessage(rawMessage: vscode.DebugProtocolMessage): void {
        const request = rawMessage as unknown as IDapRequest;
        if (request?.type !== 'request') {
            return;
        }
        void this.dispatchRequest(request);
    }

    private emitResponse(request: IDapRequest, body?: Record<string, unknown>): void {
        this.sendMessageEmitter.fire(
            makeDapResponse(this.seq++, request, body) as unknown as vscode.DebugProtocolMessage
        );
    }

    private emitError(request: IDapRequest, message: string): void {
        this.sendMessageEmitter.fire(
            makeDapErrorResponse(this.seq++, request, message) as unknown as vscode.DebugProtocolMessage
        );
    }

    private emitEvent(event: string, body?: Record<string, unknown>): void {
        this.sendMessageEmitter.fire(
            makeDapEvent(this.seq++, event, body) as unknown as vscode.DebugProtocolMessage
        );
    }

    private emitConsole(output: string, category: 'console' | 'stderr' = 'console'): void {
        this.emitEvent('output', { category, output: `${output}\n` });
    }

    private getAllBreakpoints() {
        return convertDapBreakpointsToLsp(this.breakpointsByUri, this.functionBreakpoints);
    }

    private async dispatchRequest(request: IDapRequest): Promise<void> {
        const handlers: Record<string, () => void | Promise<void>> = {
            initialize: () => {
                this.emitResponse(request, {
                    supportsConfigurationDoneRequest: true,
                    supportsFunctionBreakpoints: true,
                    supportsTerminateRequest: true
                });
                this.emitEvent('initialized');
            },
            setBreakpoints: () => this.handleSetBreakpoints(request),
            setFunctionBreakpoints: () => this.handleSetFunctionBreakpoints(request),
            configurationDone: () => this.emitResponse(request),
            launch: () => this.handleLaunch(request),
            threads: () =>
                this.emitResponse(request, { threads: [{ id: THREAD_ID, name: 'LALR(1) Parser' }] }),
            stackTrace: () => this.handleStackTrace(request),
            scopes: () => this.handleScopes(request),
            variables: () => this.handleVariables(request),
            continue: () => this.handleStep(request, 'continue'),
            next: () => this.handleStep(request, 'token'),
            stepIn: () => this.handleStep(request, 'micro'),
            stepOut: () => this.handleStep(request, 'reduction'),
            terminate: () => this.handleTerminate(request),
            disconnect: () => this.handleTerminate(request)
        };
        const handler = handlers[request.command];
        if (handler) {
            await handler();
            return;
        }
        this.emitResponse(request);
    }

    private async handleTerminate(request: IDapRequest): Promise<void> {
        await this.stopActiveSession();
        this.emitResponse(request);
    }

    private handleSetBreakpoints(request: IDapRequest): void {
        const args = request.arguments ?? {};
        const source = args.source as { path?: string } | undefined;
        const rawBreakpoints = (args.breakpoints as Array<{ line: number }> | undefined) ?? [];
        const lines = rawBreakpoints.map((bp) => bp.line);
        if (source?.path) {
            const uri = vscode.Uri.file(path.resolve(source.path)).toString();
            this.breakpointsByUri.set(uri, lines);
        }
        if (this.sessionId) {
            void this.client.debugState(this.sessionId, this.getAllBreakpoints());
        }
        this.emitResponse(request, {
            breakpoints: lines.map((line) => ({ verified: true, line }))
        });
    }

    private handleSetFunctionBreakpoints(request: IDapRequest): void {
        const args = request.arguments ?? {};
        const raw = (args.breakpoints as Array<{ name: string }> | undefined) ?? [];
        this.functionBreakpoints = raw.map((bp) => bp.name).filter(Boolean);
        if (this.sessionId) {
            void this.client.debugState(this.sessionId, this.getAllBreakpoints());
        }
        this.emitResponse(request, {
            breakpoints: this.functionBreakpoints.map(() => ({ verified: true }))
        });
    }

    private async handleLaunch(request: IDapRequest): Promise<void> {
        const opts = parseLaunchArgs(request.arguments ?? {});
        if (!opts.grammar) {
            this.emitError(request, 'Missing grammar file path for lark-debug launch.');
            return;
        }

        this.grammarPath = path.resolve(opts.grammar);
        const grammarUri = vscode.Uri.file(this.grammarPath);
        await vscode.workspace.openTextDocument(grammarUri);

        let snapshot = await this.client.debugStart(grammarUri.toString(), {
            input: opts.input,
            startRule: opts.startRule,
            parser: 'lalr',
            lexer: opts.lexer,
            keepAllTokens: opts.keepAllTokens,
            breakpoints: this.getAllBreakpoints()
        });
        if (!snapshot) {
            this.emitError(request, 'Failed to start LALR(1) debug session on language server.');
            this.emitEvent('terminated');
            return;
        }

        this.sessionId = snapshot.sessionId ?? undefined;
        this.emitResponse(request);

        if (!opts.stopOnEntry && this.sessionId && snapshot.status === 'paused') {
            snapshot =
                (await this.client.debugStep(this.sessionId, 'continue', this.getAllBreakpoints())) ??
                snapshot;
        }
        await this.applySnapshot(snapshot);
    }

    private handleStackTrace(request: IDapRequest): void {
        const frames = this.lastSnapshot
            ? buildStackFrames(this.lastSnapshot, this.grammarPath)
            : [];
        this.emitResponse(request, { stackFrames: frames, totalFrames: frames.length });
    }

    private handleScopes(request: IDapRequest): void {
        const scopes = this.lastSnapshot ? this.variables.buildScopes(this.lastSnapshot) : [];
        this.emitResponse(request, { scopes });
    }

    private handleVariables(request: IDapRequest): void {
        const ref = Number(request.arguments?.variablesReference ?? 0);
        this.emitResponse(request, { variables: this.variables.get(ref) });
    }

    private async handleStep(
        request: IDapRequest,
        granularity: LarkDebugGranularity
    ): Promise<void> {
        if (!this.sessionId) {
            this.emitResponse(request, { allThreadsContinued: true });
            return;
        }
        const snapshot = await this.client.debugStep(
            this.sessionId,
            granularity,
            this.getAllBreakpoints()
        );
        this.emitResponse(request, { allThreadsContinued: true });
        if (!snapshot) {
            this.emitConsole('Debug session ended unexpectedly.', 'stderr');
            await this.stopActiveSession();
            this.emitEvent('terminated');
            return;
        }
        await this.applySnapshot(snapshot);
    }

    private updateLookaheadDecoration(snapshot: ILarkDebugSnapshot): void {
        if (!this.inputDocumentUri) {
            return;
        }
        const editor = vscode.window.visibleTextEditors.find(
            (ed) => ed.document.uri.toString() === this.inputDocumentUri?.toString()
        );
        if (!editor) {
            return;
        }
        const tok = snapshot.lookaheadToken;
        if (!tok || snapshot.status !== 'paused') {
            editor.setDecorations(this.tokenDecoration, []);
            return;
        }
        const range = new vscode.Range(
            tok.range.start.line,
            tok.range.start.character,
            tok.range.end.line,
            tok.range.end.character
        );
        editor.setDecorations(this.tokenDecoration, [range]);
    }

    private async applySnapshot(snapshot: ILarkDebugSnapshot): Promise<void> {
        this.lastSnapshot = snapshot;
        this.emitConsole(formatStepConsoleLine(snapshot));
        this.updateLookaheadDecoration(snapshot);

        if (snapshot.status === 'paused') {
            this.emitEvent('stopped', {
                reason: snapshot.reason === 'breakpoint' ? 'breakpoint' : 'step',
                threadId: THREAD_ID
            });
            return;
        }

        if (snapshot.status === 'completed') {
            if (snapshot.prettyText) {
                this.emitConsole(`\nParse completed:\n${snapshot.prettyText}`);
            }
            await this.stopActiveSession();
            this.emitEvent('terminated');
            return;
        }

        const err = snapshot.error;
        this.emitConsole(err ? `Error: ${err.message}` : 'Parse error during debugging.', 'stderr');
        if (err?.kind === 'grammar_error') {
            void vscode.window
                .showErrorMessage(err.message, 'Show LALR(1) State & Conflict Graph')
                .then((choice) => {
                    if (choice === 'Show LALR(1) State & Conflict Graph') {
                        void vscode.commands.executeCommand(`${this.languageServerModule}.showLalrGraph`);
                    }
                });
        }
        await this.stopActiveSession();
        this.emitEvent('terminated');
    }

    private async stopActiveSession(): Promise<void> {
        this.clearDecorations();
        const id = this.sessionId;
        this.sessionId = undefined;
        if (id) {
            await this.client.debugStop(id);
        }
    }

    private clearDecorations(): void {
        if (!this.inputDocumentUri) {
            return;
        }
        for (const editor of vscode.window.visibleTextEditors) {
            if (editor.document.uri.toString() === this.inputDocumentUri.toString()) {
                editor.setDecorations(this.tokenDecoration, []);
            }
        }
    }

    public dispose(): void {
        void this.stopActiveSession();
        this.tokenDecoration.dispose();
        this.sendMessageEmitter.dispose();
    }
}
