export interface ILarkPosition {
    line: number;
    character: number;
}

export interface ILarkRange {
    start: ILarkPosition;
    end: ILarkPosition;
}

export interface ILarkLocation {
    uri: string;
    range: ILarkRange;
}

export interface IRailroadLiteralNode {
    type: 'literal';
    value: string;
    caseInsensitive: boolean;
}

export interface IRailroadRegexNode {
    type: 'regex';
    pattern: string;
    flags: string;
}

export interface IRailroadCharRangeNode {
    type: 'char_range';
    start: string;
    end: string;
}

export interface IRailroadEmptyNode {
    type: 'empty';
}

export interface IRailroadTerminalNode {
    type: 'terminal';
    name: string;
    isStdlib: boolean;
    targetUri: string | null;
    targetRange: ILarkRange | null;
}

export interface IRailroadNonterminalNode {
    type: 'nonterminal';
    name: string;
    targetUri: string | null;
    targetRange: ILarkRange | null;
}

export interface IRailroadSequenceNode {
    type: 'sequence';
    items: RailroadNode[];
}

export interface IRailroadChoiceNode {
    type: 'choice';
    branches: RailroadNode[];
}

export interface IRailroadOptionalNode {
    type: 'optional';
    item: RailroadNode;
}

export interface IRailroadOneOrMoreNode {
    type: 'one_or_more';
    item: RailroadNode;
    separator: RailroadNode | null;
}

export interface IRailroadZeroOrMoreNode {
    type: 'zero_or_more';
    item: RailroadNode;
    separator: RailroadNode | null;
}

export interface IRailroadRepeatNode {
    type: 'repeat';
    item: RailroadNode;
    min: number;
    max: number | null;
}

export interface IRailroadTemplateCallNode {
    type: 'template_call';
    template: string;
    arguments: RailroadNode[];
    expanded: RailroadNode | null;
}

export interface IRailroadAliasNode {
    type: 'alias';
    name: string;
    item: RailroadNode;
}

export type RailroadNode =
    | IRailroadLiteralNode
    | IRailroadRegexNode
    | IRailroadCharRangeNode
    | IRailroadEmptyNode
    | IRailroadTerminalNode
    | IRailroadNonterminalNode
    | IRailroadSequenceNode
    | IRailroadChoiceNode
    | IRailroadOptionalNode
    | IRailroadOneOrMoreNode
    | IRailroadZeroOrMoreNode
    | IRailroadRepeatNode
    | IRailroadTemplateCallNode
    | IRailroadAliasNode;

export interface ILarkRailroadDiagram {
    name: string;
    kind: 'rule' | 'terminal';
    modifiers: string[];
    parameters: string[];
    priority: number;
    directive: string | null;
    sourceUri: string;
    range: ILarkRange;
    selectionRange: ILarkRange;
    referencedSymbols: string[];
    root: RailroadNode;
}

export interface ILarkRailroadResponse {
    uri: string;
    diagrams: ILarkRailroadDiagram[];
}

export interface ILarkRailroadOptions {
    ruleName?: string;
    includeTerminals?: boolean;
    expandTemplates?: boolean;
    includeImported?: boolean;
}

export interface ILarkDependencyNode {
    id: string;
    label: string;
    kind: 'rule' | 'terminal' | 'imported_rule' | 'imported_terminal' | 'unresolved';
    uri: string | null;
    range: ILarkRange | null;
    selectionRange: ILarkRange | null;
    modulePath: string | null;
    isStdlib: boolean;
    isStart: boolean;
    isReachable: boolean;
    inCycle: boolean;
    sccId: number | null;
}

export interface ILarkDependencyEdge {
    source: string;
    target: string;
    kind: string;
}

export interface ILarkDependencyGraphResponse {
    uri: string;
    nodes: ILarkDependencyNode[];
    edges: ILarkDependencyEdge[];
    cycles: string[][];
}

export interface ILarkDependencyGraphOptions {
    includeTerminals?: boolean;
    includeImported?: boolean;
}

export interface ILarkLalrReduction {
    lookahead: string;
    rule: string;
}

export interface ILarkLalrState {
    id: number;
    isStart: boolean;
    hasConflict: boolean;
    kernelItems: string[];
    closureItems: string[];
    reductions: ILarkLalrReduction[];
}

export interface ILarkLalrTransition {
    from: number;
    to: number;
    source: number;
    target: number;
    symbol: string;
    isTerminal: boolean;
}

export interface ILarkLalrConflict {
    stateId: number;
    kind: 'shift_reduce' | 'reduce_reduce';
    lookahead: string;
    reduceRule?: string;
    shiftRules?: string[];
    rules?: string[];
}

export interface ILarkLalrGraphResponse {
    uri: string;
    ok: boolean;
    error: string | null;
    totalStates: number;
    truncated: boolean;
    states: ILarkLalrState[];
    transitions: ILarkLalrTransition[];
    conflicts: ILarkLalrConflict[];
}

export interface ILarkLalrGraphOptions {
    ruleFilter?: string;
    maxStates?: number;
}

export interface ILarkPreviewToken {
    type: string;
    value: string;
    range: ILarkRange;
    startOffset: number;
    endOffset: number;
    grammarLocation: ILarkLocation | null;
}

export interface ILarkParseTreeNode {
    id: string;
    kind: 'rule' | 'token' | 'ambig' | 'none';
    label: string;
    ruleName?: string;
    isAlias?: boolean;
    type?: string;
    value?: string;
    ambiguityCount?: number;
    range?: ILarkRange | null;
    startOffset?: number | null;
    endOffset?: number | null;
    grammarLocation?: ILarkLocation | null;
    children?: ILarkParseTreeNode[];
}

export interface ILarkParseError {
    kind: string;
    message: string;
    line: number;
    character: number;
    offset: number;
    length: number;
    expected: string[];
    unexpected: string | null;
    context: string;
}

export interface ILarkParsePreviewRequest {
    inputText: string;
    startRule?: string;
    parser?: 'earley' | 'lalr';
    lexer?: string;
    ambiguity?: 'resolve' | 'explicit';
    keepAllTokens?: boolean;
    maybePlaceholders?: boolean;
    timeoutMs?: number;
}

export interface ILarkParsePreviewResponse {
    ok: boolean;
    uri: string;
    startRule: string;
    availableStartRules: string[];
    parser: 'earley' | 'lalr';
    lexer: string;
    ambiguity: string;
    cacheHit: boolean;
    warnings: string[];
    tokens: ILarkPreviewToken[];
    parseTree: ILarkParseTreeNode | null;
    prettyText: string | null;
    treeTruncated: boolean;
    error: ILarkParseError | null;
}

export interface ILarkSavedTestCase {
    id: string;
    name: string;
    startRule: string;
    parser: 'earley' | 'lalr';
    lexer: string;
    ambiguity: 'resolve' | 'explicit';
    keepAllTokens: boolean;
    maybePlaceholders: boolean;
    input: string;
    expectedOk?: boolean;
}

export interface INodePosition {
    x: number;
    y: number;
}
