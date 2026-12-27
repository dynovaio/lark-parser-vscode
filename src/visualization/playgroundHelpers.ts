import type { ILarkParseError, ILarkParseTreeNode } from './types';

export interface IOffsetSpan {
    startOffset: number;
    endOffset: number;
}

export interface IRawErrorSpan {
    startLine: number;
    startChar: number;
    endLine: number;
    endChar: number;
}

export function treeHasAmbiguity(node: ILarkParseTreeNode | null | undefined): boolean {
    if (!node) {
        return false;
    }
    if (node.kind === 'ambig') {
        return true;
    }
    for (const child of node.children ?? []) {
        if (treeHasAmbiguity(child)) {
            return true;
        }
    }
    return false;
}

export function clampOffsetSpan(
    startOffset: unknown,
    endOffset: unknown,
    textLength: number
): IOffsetSpan | undefined {
    if (typeof startOffset !== 'number' || !Number.isFinite(startOffset)) {
        return undefined;
    }
    const maxLen = Math.max(0, Math.floor(textLength));
    const start = Math.max(0, Math.min(maxLen, Math.floor(startOffset)));
    const rawEnd =
        typeof endOffset === 'number' && Number.isFinite(endOffset)
            ? Math.floor(endOffset)
            : start;
    const end = Math.max(start, Math.min(maxLen, rawEnd));
    return { startOffset: start, endOffset: end };
}

export function computeErrorSpan(error: Pick<ILarkParseError, 'line' | 'character' | 'length'>): IRawErrorSpan {
    const startLine = Math.max(0, Math.floor(error.line || 0));
    const startChar = Math.max(0, Math.floor(error.character || 0));
    const len = typeof error.length === 'number' && Number.isFinite(error.length) && error.length > 0
        ? Math.floor(error.length)
        : 1;
    return {
        startLine,
        startChar,
        endLine: startLine,
        endChar: startChar + len
    };
}
