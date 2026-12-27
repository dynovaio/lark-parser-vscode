import * as fs from 'fs';
import * as path from 'path';
import type {
    ILarkGeneratedSentence,
    LarkPythonStubStyle,
    LarkStandaloneFormat
} from './types';

const PYTHON_IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PYTHON_KEYWORDS = new Set([
    'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break',
    'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally',
    'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal',
    'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield'
]);

function toPascalCase(stem: string): string {
    const parts = stem
        .split(/[^A-Za-z0-9]+/)
        .filter((part) => part.length > 0);
    if (parts.length === 0) {
        return 'Grammar';
    }
    const joined = parts
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('');
    return /^[0-9]/.test(joined) ? `Grammar${joined}` : joined;
}

export function deriveDefaultClassName(
    grammarPathOrUri: string,
    style: LarkPythonStubStyle
): string {
    const base = path.basename(grammarPathOrUri);
    const stem = path.basename(base, path.extname(base));
    const prefix = toPascalCase(stem);
    return style === 'ast_utils' ? `${prefix}Visitor` : `${prefix}Transformer`;
}

export function validatePythonClassName(value: string): string | undefined {
    const trimmed = value.trim();
    if (!trimmed) {
        return undefined;
    }
    if (!PYTHON_IDENTIFIER_RE.test(trimmed)) {
        return 'Class name must be a valid Python identifier (letters, digits, underscores; cannot start with a digit).';
    }
    if (PYTHON_KEYWORDS.has(trimmed)) {
        return `'${trimmed}' is a reserved Python keyword.`;
    }
    return undefined;
}

export function deriveStandaloneFileName(
    grammarPath: string,
    format: LarkStandaloneFormat
): string {
    const stem = path.basename(grammarPath, path.extname(grammarPath)) || 'grammar';
    return format === 'json' ? `${stem}_lalr.json` : `${stem}_standalone.py`;
}

function isWithinWorkspace(workspaceRoot: string, candidate: string): boolean {
    const resolvedRoot = path.resolve(workspaceRoot);
    const resolvedCandidate = path.resolve(candidate);
    return resolvedCandidate.startsWith(resolvedRoot + path.sep);
}

function isExistingDirectory(filePath: string): boolean {
    try {
        return fs.statSync(filePath).isDirectory();
    } catch {
        return false;
    }
}

export function resolveStandaloneSaveTarget(
    workspaceRoot: string,
    grammarPath: string,
    configuredOutput: string,
    format: LarkStandaloneFormat
): string | undefined {
    const expectedExt = format === 'json' ? '.json' : '.py';
    const defaultName = deriveStandaloneFileName(grammarPath, format);
    const trimmed = configuredOutput.trim();

    if (!trimmed) {
        const besideGrammar = path.resolve(path.dirname(grammarPath), defaultName);
        return isWithinWorkspace(workspaceRoot, besideGrammar) ? besideGrammar : undefined;
    }

    if (path.isAbsolute(trimmed)) {
        return undefined;
    }

    const resolvedRoot = path.resolve(workspaceRoot);
    let candidate = path.resolve(resolvedRoot, trimmed);
    if (!isWithinWorkspace(resolvedRoot, candidate)) {
        return undefined;
    }

    if (trimmed.endsWith('/') || trimmed.endsWith('\\') || isExistingDirectory(candidate)) {
        candidate = path.resolve(candidate, defaultName);
        if (!isWithinWorkspace(resolvedRoot, candidate)) {
            return undefined;
        }
    }

    if (path.extname(candidate).toLowerCase() !== expectedExt) {
        return undefined;
    }

    return candidate;
}

function toPythonStringLiteral(value: string): string {
    return JSON.stringify(value)
        .replace(/\\u([0-9a-fA-F]{4})/g, '\\u$1');
}

export function formatPytestParametrize(
    startRule: string,
    sentences: readonly ILarkGeneratedSentence[]
): string {
    const safeRule = startRule.replace(/[^A-Za-z0-9_]/g, '_') || 'start';
    const items = sentences.map((s) => `    ${toPythonStringLiteral(s.text)},`).join('\n');
    const body = items ? `\n${items}\n` : '';
    return [
        'import pytest',
        '',
        '',
        `@pytest.mark.parametrize("sample", [${body}])`,
        `def test_${safeRule}_samples(parser, sample: str) -> None:`,
        '    tree = parser.parse(sample)',
        '    assert tree is not None',
        ''
    ].join('\n');
}
