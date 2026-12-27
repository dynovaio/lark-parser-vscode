import type { ILarkRange } from '../visualization/types';

export interface ILarkAliasChild {
    name: string;
    symbolKind: 'rule' | 'terminal';
    optional: boolean;
    repeated: boolean;
}

export interface ILarkAliasProducer {
    ruleName: string;
    alias: string | null;
    sourceUri: string;
    isImported: boolean;
    directive: string | null;
    modifiers: string[];
    inlining: 'never' | 'conditional' | 'always';
    range: ILarkRange;
    selectionRange: ILarkRange;
    expansionText: string;
    children: ILarkAliasChild[];
}

export interface ILarkAliasArity {
    min: number;
    max: number | null;
    isVariadic: boolean;
}

export interface ILarkAliasNode {
    name: string;
    kind: 'alias' | 'rule' | 'inlined_rule';
    isEmitted: boolean;
    inlining: 'never' | 'conditional' | 'always';
    hasMultipleProducers: boolean;
    arity: ILarkAliasArity;
    signatureHint: string;
    producers: ILarkAliasProducer[];
}

export interface ILarkDocumentAliasesOptions {
    includeImported?: boolean;
    keepAllTokens?: boolean;
}

export interface ILarkDocumentAliasesResponse {
    uri: string;
    nodes: ILarkAliasNode[];
}

export type LarkPythonStubStyle = 'transformer' | 'v_args_inline' | 'ast_utils';

export interface ILarkGeneratePythonStubsOptions {
    style?: LarkPythonStubStyle;
    className?: string;
    includeImported?: boolean;
    keepAllTokens?: boolean;
    includeDocstrings?: boolean;
}

export interface ILarkGeneratePythonStubsResponse {
    uri: string;
    ok: boolean;
    error: string | null;
    style: LarkPythonStubStyle;
    className: string;
    nodeCount: number;
    code: string | null;
}

export type LarkStandaloneFormat = 'python' | 'json';
export type LarkStandaloneSettingFormat = 'python' | 'python-compressed' | 'json';

export interface ILarkGenerateStandaloneOptions {
    format?: LarkStandaloneFormat;
    startRules?: string[];
    lexer?: string;
    compress?: boolean;
    keepAllTokens?: boolean;
    maybePlaceholders?: boolean;
}

export interface ILarkGenerateStandaloneResponse {
    uri: string;
    ok: boolean;
    error: string | null;
    format: LarkStandaloneFormat;
    startRules: string[];
    lexer: string;
    compressed: boolean;
    byteLength: number;
    lineCount: number;
    content: string | null;
}

export interface ILarkGeneratedSentence {
    text: string;
    tokenCount: number;
    charLength: number;
    depth: number;
    valid: boolean;
    error: string | null;
}

export interface ILarkGenerateSentencesOptions {
    startRule?: string;
    count?: number;
    maxDepth?: number;
    maxRepeat?: number;
    convergenceFactor?: number;
    seed?: number;
    joinWith?: string;
    asciiOnly?: boolean;
    verifyParse?: boolean;
    includeInvalid?: boolean;
}

export interface ILarkGenerateSentencesResponse {
    uri: string;
    ok: boolean;
    error: string | null;
    startRule: string;
    availableStartRules: string[];
    seed: number | null;
    separator: string;
    hasDeclaredTerminals: boolean;
    warnings: string[];
    sentences: ILarkGeneratedSentence[];
}
