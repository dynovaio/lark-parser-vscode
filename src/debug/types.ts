import type {
    ILarkLocation,
    ILarkParseError,
    ILarkParseTreeNode,
    ILarkPreviewToken
} from '../visualization/types';

export type LarkDebugGranularity = 'micro' | 'token' | 'reduction' | 'continue';

export type LarkDebugBreakpoint = string | { uri: string; line: number };

export interface ILarkDebugStartOptions {
    input: string;
    startRule?: string;
    parser?: 'lalr';
    lexer?: 'contextual' | 'basic' | 'auto';
    keepAllTokens?: boolean;
    breakpoints?: LarkDebugBreakpoint[];
}

export interface ILarkDebugShiftAction {
    kind: 'shift';
    token: ILarkPreviewToken;
    toState: number;
}

export interface ILarkDebugReduceAction {
    kind: 'reduce';
    rule: string;
    alias: string | null;
    poppedCount: number;
    toState: number;
    grammarLocation: ILarkLocation | null;
}

export type ILarkDebugAction = ILarkDebugShiftAction | ILarkDebugReduceAction;

export interface ILarkDebugKernelItem {
    rule: string;
    alias: string | null;
    beforeDot: string[];
    afterDot: string[];
    isComplete: boolean;
    lookaheads: string[];
    targetState?: number;
}

export interface ILarkDebugStateEntry {
    stateId: number;
    label: string;
    kernelItems: string[];
    items: ILarkDebugKernelItem[];
}

export interface ILarkDebugSnapshot {
    sessionId: string | null;
    uri: string;
    startRule: string | null;
    lexer: string;
    status: 'paused' | 'completed' | 'error';
    reason: 'entry' | 'step' | 'breakpoint' | 'eof' | 'error';
    stepCount: number;
    lastAction: ILarkDebugAction | null;
    lookaheadToken: ILarkPreviewToken | null;
    consumedTokens: ILarkPreviewToken[];
    stateStack: ILarkDebugStateEntry[];
    valueStack: ILarkParseTreeNode[];
    accepts: string[];
    activeBreakpoints: LarkDebugBreakpoint[];
    resultTree: ILarkParseTreeNode | null;
    prettyText: string | null;
    error: ILarkParseError | null;
}

export interface ILarkDebugStopResponse {
    stopped: boolean;
    sessionId: string;
}

export interface ILarkDebugConfiguration {
    type: string;
    name: string;
    request: string;
    grammar?: string;
    input?: string;
    inputFile?: string;
    startRule?: string;
    lexer?: 'contextual' | 'basic' | 'auto';
    keepAllTokens?: boolean;
    stopOnEntry?: boolean;
}
