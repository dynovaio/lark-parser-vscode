const RULE_NAME_RE = /^_?[a-z][_a-z0-9]*$/;
const TERMINAL_NAME_RE = /^_?[A-Z][_A-Z0-9]*$/;
const IDENT_WORDS_RE = /[A-Za-z0-9]+/g;

export function validateRuleName(value: string): string | undefined {
    const trimmed = value.trim();
    if (!trimmed) {
        return 'Rule name cannot be empty.';
    }
    if (!RULE_NAME_RE.test(trimmed)) {
        return 'Rule names must start with a lowercase letter (optionally prefixed with "_") and contain only lowercase letters, digits, or underscores.';
    }
    return undefined;
}

export function validateTerminalName(value: string): string | undefined {
    const trimmed = value.trim();
    if (!trimmed) {
        return 'Terminal name cannot be empty.';
    }
    if (!TERMINAL_NAME_RE.test(trimmed)) {
        return 'Terminal names must start with an uppercase letter (optionally prefixed with "_") and contain only uppercase letters, digits, or underscores.';
    }
    return undefined;
}

export function isStringOrRegexLiteral(selectedText: string): boolean {
    const trimmed = selectedText.trim();
    if (!trimmed) {
        return false;
    }
    return (
        (trimmed.startsWith('"') && (trimmed.endsWith('"') || trimmed.endsWith('"i'))) ||
        (trimmed.startsWith('/') && trimmed.length >= 2)
    );
}

export function suggestExtractedName(selectedText: string, kind: 'rule' | 'terminal'): string {
    const trimmed = selectedText.trim();
    const isStringLiteral =
        trimmed.startsWith('"') && (trimmed.endsWith('"') || trimmed.endsWith('"i'));
    const isRegexLiteral = trimmed.startsWith('/');

    if (isStringLiteral) {
        const inner = trimmed.replace(/^"/, '').replace(/"i?$/, '');
        const words = inner.match(IDENT_WORDS_RE);
        if (words && words.length > 0) {
            const joined = words.join('_');
            if (kind === 'terminal') {
                return `KW_${joined.toUpperCase()}`;
            }
            const lower = joined.toLowerCase();
            return /^[a-z]/.test(lower) ? `${lower}_kw` : `rule_${lower}`;
        }
    }

    if (isRegexLiteral && kind === 'terminal') {
        return 'EXTRACTED_TERM';
    }

    return kind === 'terminal' ? 'EXTRACTED_TERM' : 'extracted_rule';
}
