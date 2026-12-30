import type {
    ILarkGeneratedSentence,
    ILarkGenerateSentencesOptions
} from '../codegen/types';
import type { ILarkSavedTestCase } from './types';

export interface IClampedSentenceOptions {
    startRule?: string;
    count: number;
    maxDepth: number;
    maxRepeat: number;
    convergenceFactor: number;
    seed?: number;
    asciiOnly: boolean;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return fallback;
    }
    return Math.min(max, Math.max(min, Math.trunc(value)));
}

function clampFloat(value: unknown, min: number, max: number, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return fallback;
    }
    return Math.min(max, Math.max(min, Math.round(value * 100) / 100));
}

export function clampSentenceOptions(
    raw: Partial<ILarkGenerateSentencesOptions>
): IClampedSentenceOptions {
    const startRule =
        typeof raw.startRule === 'string' && raw.startRule.trim()
            ? raw.startRule.trim()
            : undefined;
    const seed =
        typeof raw.seed === 'number' && Number.isFinite(raw.seed)
            ? Math.trunc(raw.seed)
            : undefined;

    return {
        startRule,
        count: clampInt(raw.count, 1, 100, 10),
        maxDepth: clampInt(raw.maxDepth, 1, 60, 15),
        maxRepeat: clampInt(raw.maxRepeat, 1, 10, 3),
        convergenceFactor: clampFloat(raw.convergenceFactor, 0.1, 1.0, 0.6),
        seed,
        asciiOnly: raw.asciiOnly ?? true
    };
}

const RULE_METHOD_SYMBOL_KIND = 5;

export interface ISymbolLike {
    name: string;
    kind: number;
    children?: readonly ISymbolLike[];
}

export function extractNonTemplateRuleNames(
    symbols: readonly ISymbolLike[] | undefined
): string[] {
    if (!Array.isArray(symbols)) {
        return [];
    }
    const seen = new Set<string>();
    const rules: string[] = [];
    for (const sym of symbols) {
        const name = typeof sym?.name === 'string' ? sym.name.trim() : '';
        const hasParams = Array.isArray(sym?.children) && sym.children.length > 0;
        if (
            name &&
            sym.kind === RULE_METHOD_SYMBOL_KIND &&
            !hasParams &&
            !name.includes('{') &&
            !seen.has(name)
        ) {
            seen.add(name);
            rules.push(name);
        }
    }
    return rules;
}

export function buildSentenceTestCase(
    sentence: ILarkGeneratedSentence,
    startRule: string,
    index: number
): ILarkSavedTestCase {
    const safeRule = startRule.replace(/[^A-Za-z0-9_]/g, '_') || 'start';
    const preview = sentence.text.replace(/\s+/g, ' ').trim();
    const shortPreview = preview.length > 24 ? `${preview.slice(0, 24)}…` : preview;
    const label = shortPreview || '(empty)';

    return {
        id: `sample-${safeRule}-${index + 1}`,
        name: `Sample #${index + 1}: ${label}`,
        startRule: startRule || 'start',
        parser: 'earley',
        lexer: 'auto',
        ambiguity: 'resolve',
        keepAllTokens: false,
        maybePlaceholders: false,
        input: sentence.text,
        expectedOk: sentence.valid
    };
}
