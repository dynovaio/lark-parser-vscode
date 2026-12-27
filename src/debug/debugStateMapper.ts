import * as path from 'path';
import { fileURLToPath } from 'url';
import type { ILarkParseTreeNode, ILarkPreviewToken } from '../visualization/types';
import type {
    ILarkDebugSnapshot,
    ILarkDebugStateEntry,
    LarkDebugBreakpoint
} from './types';

export interface IDapSource {
    name?: string;
    path?: string;
}

export interface IDapStackFrame {
    id: number;
    name: string;
    line: number;
    column: number;
    source?: IDapSource;
}

export interface IDapScope {
    name: string;
    variablesReference: number;
    expensive: boolean;
}

export interface IDapVariable {
    name: string;
    value: string;
    variablesReference: number;
    type?: string;
}

function uriToFsPath(uriOrPath: string): string {
    if (uriOrPath.startsWith('file:')) {
        try {
            return fileURLToPath(uriOrPath);
        } catch {
            return uriOrPath;
        }
    }
    return uriOrPath;
}

export function convertDapBreakpointsToLsp(
    breakpointsByUri: ReadonlyMap<string, readonly number[]>,
    functionNames: readonly string[]
): LarkDebugBreakpoint[] {
    const result: LarkDebugBreakpoint[] = [];
    for (const [uri, lines] of breakpointsByUri.entries()) {
        for (const line of lines) {
            result.push({ uri, line: Math.max(0, Math.trunc(line) - 1) });
        }
    }
    for (const name of functionNames) {
        const trimmed = name.trim();
        if (trimmed) {
            result.push(trimmed);
        }
    }
    return result;
}

function buildTopFrame(
    snapshot: ILarkDebugSnapshot,
    fallbackGrammarPath: string
): IDapStackFrame {
    const action = snapshot.lastAction;
    if (action?.kind === 'reduce') {
        const loc = action.grammarLocation;
        const targetPath = loc ? uriToFsPath(loc.uri) : fallbackGrammarPath;
        const label = action.alias
            ? `Reduce ${action.rule} -> ${action.alias}`
            : `Reduce ${action.rule}`;
        return {
            id: 1,
            name: label,
            line: (loc?.range.start.line ?? 0) + 1,
            column: (loc?.range.start.character ?? 0) + 1,
            source: { name: path.basename(targetPath), path: targetPath }
        };
    }

    if (action?.kind === 'shift') {
        const loc = action.token.grammarLocation;
        const targetPath = loc ? uriToFsPath(loc.uri) : fallbackGrammarPath;
        return {
            id: 1,
            name: `Shift ${action.token.type} (${JSON.stringify(action.token.value)})`,
            line: (loc?.range.start.line ?? 0) + 1,
            column: (loc?.range.start.character ?? 0) + 1,
            source: { name: path.basename(targetPath), path: targetPath }
        };
    }

    return {
        id: 1,
        name: `Entry (${snapshot.startRule ?? 'start'})`,
        line: 1,
        column: 1,
        source: {
            name: path.basename(fallbackGrammarPath),
            path: fallbackGrammarPath
        }
    };
}

export function buildStackFrames(
    snapshot: ILarkDebugSnapshot,
    fallbackGrammarPath: string
): IDapStackFrame[] {
    const frames: IDapStackFrame[] = [buildTopFrame(snapshot, fallbackGrammarPath)];
    const stack = snapshot.stateStack ?? [];
    for (let i = stack.length - 1; i >= 0; i--) {
        const entry = stack[i];
        const summary = entry.kernelItems[0] ?? 'start';
        frames.push({
            id: frames.length + 1,
            name: `${entry.label}: ${summary}`,
            line: 1,
            column: 1,
            source: {
                name: path.basename(fallbackGrammarPath),
                path: fallbackGrammarPath
            }
        });
    }
    return frames;
}

export class VariableHandleRegistry {
    private nextRef = 1;
    private readonly handles = new Map<number, IDapVariable[]>();

    public reset(): void {
        this.nextRef = 1;
        this.handles.clear();
    }

    public get(reference: number): IDapVariable[] {
        return this.handles.get(reference) ?? [];
    }

    private register(variables: IDapVariable[]): number {
        const ref = this.nextRef++;
        this.handles.set(ref, variables);
        return ref;
    }

    private buildTokenVariables(token: ILarkPreviewToken): number {
        return this.register([
            { name: 'type', value: token.type, variablesReference: 0, type: 'string' },
            { name: 'value', value: JSON.stringify(token.value), variablesReference: 0, type: 'string' },
            { name: 'line', value: String(token.range.start.line + 1), variablesReference: 0, type: 'number' },
            { name: 'column', value: String(token.range.start.character + 1), variablesReference: 0, type: 'number' },
            { name: 'offsets', value: `${token.startOffset}..${token.endOffset}`, variablesReference: 0, type: 'string' }
        ]);
    }

    private buildTreeVariables(node: ILarkParseTreeNode): IDapVariable {
        if (node.kind === 'token') {
            return {
                name: node.type ?? node.label,
                value: JSON.stringify(node.value ?? ''),
                variablesReference: 0,
                type: 'Token'
            };
        }
        const children = (node.children ?? []).map((child, idx) => {
            const v = this.buildTreeVariables(child);
            return { ...v, name: `[${idx}] ${v.name}` };
        });
        const ref = children.length > 0 ? this.register(children) : 0;
        return {
            name: node.ruleName ?? node.label,
            value: node.isAlias ? `Tree(alias: ${node.label})` : `Tree(${node.label})`,
            variablesReference: ref,
            type: 'Tree'
        };
    }

    private buildStateEntryVariables(entry: ILarkDebugStateEntry): number {
        const vars = entry.kernelItems.map((item, idx) => ({
            name: `item[${idx}]`,
            value: item,
            variablesReference: 0,
            type: 'LRItem'
        }));
        return this.register(vars);
    }

    private buildLookaheadScope(snapshot: ILarkDebugSnapshot): IDapScope {
        const actionText = snapshot.lastAction
            ? snapshot.lastAction.kind === 'shift'
                ? `shift ${snapshot.lastAction.token.type} -> s${snapshot.lastAction.toState}`
                : `reduce ${snapshot.lastAction.rule}${snapshot.lastAction.alias ? ` -> ${snapshot.lastAction.alias}` : ''} (pop ${snapshot.lastAction.poppedCount})`
            : 'none';

        const acceptsRef = snapshot.accepts.length > 0
            ? this.register(
                snapshot.accepts.map((term, idx) => ({
                    name: `[${idx}]`,
                    value: term,
                    variablesReference: 0,
                    type: 'terminal'
                }))
            )
            : 0;

        const lookaheadVar: IDapVariable = snapshot.lookaheadToken
            ? {
                name: 'lookaheadToken',
                value: `${snapshot.lookaheadToken.type} (${JSON.stringify(snapshot.lookaheadToken.value)})`,
                variablesReference: this.buildTokenVariables(snapshot.lookaheadToken),
                type: 'Token'
            }
            : { name: 'lookaheadToken', value: 'EOF', variablesReference: 0, type: 'EOF' };

        const ref = this.register([
            { name: 'stepCount', value: String(snapshot.stepCount), variablesReference: 0, type: 'number' },
            { name: 'status', value: `${snapshot.status} (${snapshot.reason})`, variablesReference: 0, type: 'string' },
            { name: 'lastAction', value: actionText, variablesReference: 0, type: 'string' },
            lookaheadVar,
            {
                name: 'accepts',
                value: `${snapshot.accepts.length} expected terminal(s)`,
                variablesReference: acceptsRef,
                type: 'string[]'
            }
        ]);
        return { name: 'Lookahead & Action', variablesReference: ref, expensive: false };
    }

    private buildValueStackScope(snapshot: ILarkDebugSnapshot): IDapScope {
        const vars = (snapshot.valueStack ?? []).map((node, idx) => {
            const v = this.buildTreeVariables(node);
            return { ...v, name: `[${idx}]` };
        });
        return {
            name: 'Value Stack (Parse Forest)',
            variablesReference: this.register(vars),
            expensive: false
        };
    }

    private buildStateStackScope(snapshot: ILarkDebugSnapshot): IDapScope {
        const vars = (snapshot.stateStack ?? []).map((entry, idx) => ({
            name: `[${idx}] ${entry.label}`,
            value: `${entry.kernelItems.length} item(s)`,
            variablesReference: entry.kernelItems.length > 0 ? this.buildStateEntryVariables(entry) : 0,
            type: 'LRState'
        }));
        return {
            name: 'LR(1) State Stack',
            variablesReference: this.register(vars),
            expensive: false
        };
    }

    private buildConsumedTokensScope(snapshot: ILarkDebugSnapshot): IDapScope {
        const vars = (snapshot.consumedTokens ?? []).map((tok, idx) => ({
            name: `[${idx}] ${tok.type}`,
            value: JSON.stringify(tok.value),
            variablesReference: this.buildTokenVariables(tok),
            type: 'Token'
        }));
        return {
            name: 'Consumed Tokens',
            variablesReference: this.register(vars),
            expensive: false
        };
    }

    public buildScopes(snapshot: ILarkDebugSnapshot): IDapScope[] {
        this.reset();
        return [
            this.buildLookaheadScope(snapshot),
            this.buildValueStackScope(snapshot),
            this.buildStateStackScope(snapshot),
            this.buildConsumedTokensScope(snapshot)
        ];
    }
}

export function formatStepConsoleLine(snapshot: ILarkDebugSnapshot): string {
    const action = snapshot.lastAction;
    const actionLabel = !action
        ? 'entry'
        : action.kind === 'shift'
            ? `SHIFT ${action.token.type}=${JSON.stringify(action.token.value)} -> s${action.toState}`
            : `REDUCE ${action.rule}${action.alias ? ` -> ${action.alias}` : ''} (pop ${action.poppedCount}, goto s${action.toState})`;
    const next = snapshot.lookaheadToken
        ? `next: ${snapshot.lookaheadToken.type}`
        : 'next: EOF';
    return `[step ${snapshot.stepCount}] ${actionLabel} | ${next}`;
}
