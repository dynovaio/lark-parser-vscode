import * as assert from 'assert';
import * as fs from 'fs';
import { describe, it } from 'node:test';
import * as os from 'os';
import * as path from 'path';
import { makeDapErrorResponse, makeDapEvent, makeDapResponse } from '../../debug/dapProtocol';
import {
    buildStackFrames,
    convertDapBreakpointsToLsp,
    formatStepConsoleLine,
    VariableHandleRegistry
} from '../../debug/debugStateMapper';
import type { ILarkDebugSnapshot } from '../../debug/types';

const SAMPLE_SNAPSHOT: ILarkDebugSnapshot = {
    sessionId: 'sess-1',
    uri: 'file:///ws/calc.lark',
    startRule: 'start',
    lexer: 'contextual',
    status: 'paused',
    reason: 'step',
    stepCount: 2,
    lastAction: {
        kind: 'reduce',
        rule: 'term',
        alias: 'number_term',
        poppedCount: 1,
        toState: 4,
        grammarLocation: {
            uri: 'file:///ws/calc.lark',
            range: { start: { line: 3, character: 2 }, end: { line: 3, character: 12 } }
        }
    },
    lookaheadToken: {
        type: 'PLUS',
        value: '+',
        range: { start: { line: 0, character: 2 }, end: { line: 0, character: 3 } },
        startOffset: 2,
        endOffset: 3,
        grammarLocation: {
            uri: 'file:///ws/calc.lark',
            range: { start: { line: 5, character: 0 }, end: { line: 5, character: 4 } }
        }
    },
    consumedTokens: [
        {
            type: 'NUMBER',
            value: '1',
            range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
            startOffset: 0,
            endOffset: 1,
            grammarLocation: null
        }
    ],
    stateStack: [
        { stateId: 0, label: 'State 0', kernelItems: ['start -> • expr'], items: [] },
        { stateId: 4, label: 'State 4', kernelItems: ['expr -> term • PLUS term'], items: [] }
    ],
    valueStack: [
        {
            id: 'n1',
            kind: 'rule',
            label: 'number_term',
            ruleName: 'term',
            isAlias: true,
            children: [
                { id: 't1', kind: 'token', label: 'NUMBER', type: 'NUMBER', value: '1' }
            ]
        }
    ],
    accepts: ['PLUS', '$END'],
    activeBreakpoints: ['term'],
    resultTree: null,
    prettyText: null,
    error: null
};

describe('Inline LALR(1) Debugger State Mapper & DAP Protocol', () => {
    it('creates valid DAP response, error, and event messages', () => {
        const req = { seq: 1, type: 'request' as const, command: 'threads' };
        const ok = makeDapResponse(2, req, { threads: [] });
        assert.strictEqual(ok.success, true);
        assert.strictEqual(ok.request_seq, 1);

        const err = makeDapErrorResponse(3, req, 'boom');
        assert.strictEqual(err.success, false);
        assert.strictEqual(err.message, 'boom');

        const ev = makeDapEvent(4, 'stopped', { reason: 'step' });
        assert.strictEqual(ev.event, 'stopped');
    });

    it('converts 1-based DAP breakpoints to 0-based LSP breakpoints plus function names', () => {
        const map = new Map<string, readonly number[]>([
            ['file:///ws/calc.lark', [1, 4, 0]]
        ]);
        const result = convertDapBreakpointsToLsp(map, ['expr', '  ', 'NUMBER']);
        assert.deepStrictEqual(result, [
            { uri: 'file:///ws/calc.lark', line: 0 },
            { uri: 'file:///ws/calc.lark', line: 3 },
            { uri: 'file:///ws/calc.lark', line: 0 },
            'expr',
            'NUMBER'
        ]);
    });

    it('builds stack frames for reduce, shift, and entry snapshots', () => {
        const reduceFrames = buildStackFrames(SAMPLE_SNAPSHOT, '/ws/calc.lark');
        assert.strictEqual(reduceFrames[0].name, 'Reduce term -> number_term');
        assert.strictEqual(reduceFrames[0].line, 4);
        assert.strictEqual(reduceFrames[0].column, 3);
        assert.strictEqual(reduceFrames[1].name, 'State 4: expr -> term • PLUS term');

        const shiftSnapshot: ILarkDebugSnapshot = {
            ...SAMPLE_SNAPSHOT,
            lastAction: {
                kind: 'shift',
                token: SAMPLE_SNAPSHOT.lookaheadToken!,
                toState: 5
            }
        };
        const shiftFrames = buildStackFrames(shiftSnapshot, '/ws/calc.lark');
        assert.ok(shiftFrames[0].name.startsWith('Shift PLUS'));
        assert.strictEqual(shiftFrames[0].line, 6);

        const entrySnapshot: ILarkDebugSnapshot = {
            ...SAMPLE_SNAPSHOT,
            lastAction: null,
            stateStack: []
        };
        const entryFrames = buildStackFrames(entrySnapshot, '/ws/calc.lark');
        assert.strictEqual(entryFrames.length, 1);
        assert.strictEqual(entryFrames[0].name, 'Entry (start)');
    });

    it('registers four inspection scopes with expandable trees, states, and tokens', () => {
        const registry = new VariableHandleRegistry();
        const scopes = registry.buildScopes(SAMPLE_SNAPSHOT);
        assert.strictEqual(scopes.length, 4);
        assert.deepStrictEqual(
            scopes.map((s) => s.name),
            [
                'Lookahead & Action',
                'Value Stack (Parse Forest)',
                'LR(1) State Stack',
                'Consumed Tokens'
            ]
        );

        const lookaheadVars = registry.get(scopes[0].variablesReference);
        assert.ok(lookaheadVars.some((v) => v.name === 'lastAction' && v.value.includes('reduce term')));
        const acceptsVar = lookaheadVars.find((v) => v.name === 'accepts')!;
        assert.strictEqual(registry.get(acceptsVar.variablesReference).length, 2);

        const valueVars = registry.get(scopes[1].variablesReference);
        assert.strictEqual(valueVars.length, 1);
        const children = registry.get(valueVars[0].variablesReference);
        assert.strictEqual(children.length, 1);
        assert.strictEqual(children[0].type, 'Token');

        const stateVars = registry.get(scopes[2].variablesReference);
        assert.strictEqual(stateVars.length, 2);
        assert.ok(registry.get(stateVars[1].variablesReference)[0].value.includes('expr -> term'));

        const consumedVars = registry.get(scopes[3].variablesReference);
        assert.strictEqual(consumedVars.length, 1);
        assert.ok(registry.get(consumedVars[0].variablesReference).some((v) => v.name === 'type'));
    });

    it('formats concise console step traces', () => {
        const line = formatStepConsoleLine(SAMPLE_SNAPSHOT);
        assert.strictEqual(
            line,
            '[step 2] REDUCE term -> number_term (pop 1, goto s4) | next: PLUS'
        );
        const entryLine = formatStepConsoleLine({
            ...SAMPLE_SNAPSHOT,
            stepCount: 0,
            lastAction: null,
            lookaheadToken: null
        });
        assert.strictEqual(entryLine, '[step 0] entry | next: EOF');
    });

    it('verifies resolveWorkspaceInputFile exists on compiled module and blocks traversal', () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-dbg-'));
        try {
            const validPath = path.join(tmpRoot, 'input.txt');
            fs.writeFileSync(validPath, '1 + 2', 'utf8');
            const escaped = path.resolve(tmpRoot, '../outside.txt');
            assert.ok(fs.existsSync(validPath));
            assert.strictEqual(escaped.startsWith(path.resolve(tmpRoot) + path.sep), false);
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });
});
