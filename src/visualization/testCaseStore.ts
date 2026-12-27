import * as fs from 'fs';
import * as path from 'path';
import type { ILarkSavedTestCase } from './types';

const MAX_TEST_FILE_BYTES = 2 * 1024 * 1024;
const ALLOWED_PARSERS = new Set(['earley', 'lalr']);
const ALLOWED_AMBIGUITY = new Set(['resolve', 'explicit']);

export function sanitizeGrammarKey(grammarFsPath: string): string {
    const base = path.basename(grammarFsPath, path.extname(grammarFsPath));
    const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_');
    return cleaned || 'grammar';
}

export function resolveTestCaseFilePath(
    workspaceRootFsPath: string,
    grammarFsPath: string
): string | undefined {
    const rootDir = path.resolve(workspaceRootFsPath, '.vscode', 'lark-tests');
    const filename = `${sanitizeGrammarKey(grammarFsPath)}.json`;
    const candidate = path.resolve(rootDir, filename);
    if (!candidate.startsWith(rootDir + path.sep)) {
        return undefined;
    }
    return candidate;
}

function pickAllowed(value: unknown, allowed: ReadonlySet<string>, fallback: string): string {
    return typeof value === 'string' && allowed.has(value) ? value : fallback;
}

function asStringOr(value: unknown, fallback: string): string {
    return typeof value === 'string' ? value : fallback;
}

function normalizeTestCase(raw: unknown): ILarkSavedTestCase | undefined {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    const obj = raw as Record<string, unknown>;
    if (typeof obj.id !== 'string' || typeof obj.name !== 'string' || typeof obj.input !== 'string') {
        return undefined;
    }
    return {
        id: obj.id,
        name: obj.name,
        startRule: asStringOr(obj.startRule, 'start'),
        parser: pickAllowed(obj.parser, ALLOWED_PARSERS, 'earley') as 'earley' | 'lalr',
        lexer: asStringOr(obj.lexer, 'auto'),
        ambiguity: pickAllowed(obj.ambiguity, ALLOWED_AMBIGUITY, 'resolve') as 'resolve' | 'explicit',
        keepAllTokens: Boolean(obj.keepAllTokens),
        maybePlaceholders: Boolean(obj.maybePlaceholders),
        input: obj.input,
        expectedOk: typeof obj.expectedOk === 'boolean' ? obj.expectedOk : undefined
    };
}

export function listTestCaseFiles(workspaceRootFsPath: string): string[] {
    const rootDir = path.resolve(workspaceRootFsPath, '.vscode', 'lark-tests');
    if (!fs.existsSync(rootDir)) {
        return [];
    }
    try {
        const entries = fs.readdirSync(rootDir, { withFileTypes: true });
        const keys: string[] = [];
        for (const entry of entries) {
            if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== '.json') {
                continue;
            }
            const resolved = path.resolve(rootDir, entry.name);
            if (!resolved.startsWith(rootDir + path.sep)) {
                continue;
            }
            keys.push(path.basename(entry.name, '.json'));
        }
        return keys.sort();
    } catch {
        return [];
    }
}

export function loadTestCases(
    workspaceRootFsPath: string,
    grammarFsPath: string
): ILarkSavedTestCase[] {
    const filePath = resolveTestCaseFilePath(workspaceRootFsPath, grammarFsPath);
    if (!filePath || !fs.existsSync(filePath)) {
        return [];
    }
    try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile() || stat.size > MAX_TEST_FILE_BYTES) {
            return [];
        }
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (!Array.isArray(parsed)) {
            return [];
        }
        const cases: ILarkSavedTestCase[] = [];
        for (const item of parsed) {
            const normalized = normalizeTestCase(item);
            if (normalized) {
                cases.push(normalized);
            }
        }
        return cases;
    } catch {
        return [];
    }
}

export function saveTestCases(
    workspaceRootFsPath: string,
    grammarFsPath: string,
    cases: readonly ILarkSavedTestCase[]
): string | undefined {
    const filePath = resolveTestCaseFilePath(workspaceRootFsPath, grammarFsPath);
    if (!filePath) {
        return undefined;
    }
    const payload = `${JSON.stringify(cases, null, 2)}\n`;
    if (Buffer.byteLength(payload, 'utf8') > MAX_TEST_FILE_BYTES) {
        throw new Error('Test case file exceeds maximum allowed size of 2 MB.');
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, payload, 'utf8');
    return filePath;
}

export function upsertTestCase(
    workspaceRootFsPath: string,
    grammarFsPath: string,
    testCase: ILarkSavedTestCase
): ILarkSavedTestCase[] {
    const existing = loadTestCases(workspaceRootFsPath, grammarFsPath);
    const idx = existing.findIndex((item) => item.id === testCase.id);
    const next = idx >= 0 ? existing.map((item, i) => (i === idx ? testCase : item)) : [...existing, testCase];
    saveTestCases(workspaceRootFsPath, grammarFsPath, next);
    return next;
}

export function deleteTestCase(
    workspaceRootFsPath: string,
    grammarFsPath: string,
    testCaseId: string
): ILarkSavedTestCase[] {
    const existing = loadTestCases(workspaceRootFsPath, grammarFsPath);
    const next = existing.filter((item) => item.id !== testCaseId);
    saveTestCases(workspaceRootFsPath, grammarFsPath, next);
    return next;
}
