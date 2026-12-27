import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type * as vscode from 'vscode';

const MAX_CUSTOM_CSS_BYTES = 256 * 1024;
const UNSAFE_CSS_PATTERN = /@import\b|<\/style|javascript:|expression\s*\(/i;

const XML_ESCAPE_MAP: Readonly<Record<string, string>> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
};

export function createNonce(): string {
    return crypto.randomBytes(16).toString('base64');
}

export function escapeXml(text: string): string {
    return String(text).replace(/[&<>"']/g, (char) => XML_ESCAPE_MAP[char] ?? char);
}

export function buildWebviewCsp(webview: vscode.Webview, nonce: string): string {
    const src = webview.cspSource;
    return [
        "default-src 'none'",
        `img-src ${src} data:`,
        `style-src ${src} 'nonce-${nonce}'`,
        `script-src 'nonce-${nonce}'`,
        `font-src ${src}`,
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'"
    ].join('; ');
}

export function sanitizeCustomCss(rawCss: string): string {
    if (!rawCss || Buffer.byteLength(rawCss, 'utf8') > MAX_CUSTOM_CSS_BYTES) {
        return '';
    }
    if (UNSAFE_CSS_PATTERN.test(rawCss)) {
        return '';
    }
    return rawCss;
}

export function loadWorkspaceCustomCss(
    workspaceRootFsPath: string | undefined,
    configuredPath: string
): string {
    const trimmed = configuredPath.trim();
    if (!workspaceRootFsPath || !trimmed) {
        return '';
    }
    if (path.isAbsolute(trimmed)) {
        return '';
    }
    const allowedRoot = path.resolve(workspaceRootFsPath);
    const resolvedPath = path.resolve(allowedRoot, trimmed);
    if (!resolvedPath.startsWith(allowedRoot + path.sep)) {
        return '';
    }
    if (path.extname(resolvedPath).toLowerCase() !== '.css') {
        return '';
    }
    try {
        const stat = fs.statSync(resolvedPath);
        if (!stat.isFile() || stat.size > MAX_CUSTOM_CSS_BYTES) {
            return '';
        }
        const content = fs.readFileSync(resolvedPath, 'utf8');
        return sanitizeCustomCss(content);
    } catch {
        return '';
    }
}

export function isAllowedLarkUri(rawUri: unknown): rawUri is string {
    if (typeof rawUri !== 'string' || !rawUri.trim()) {
        return false;
    }
    return rawUri.startsWith('file:') && rawUri.toLowerCase().endsWith('.lark');
}

export interface IWebviewDocumentOptions {
    title: string;
    csp: string;
    nonce: string;
    scriptUri: string;
    styles: string;
    body: string;
}

export function buildWebviewDocument(options: IWebviewDocumentOptions): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta http-equiv="Content-Security-Policy" content="${escapeXml(options.csp)}" />
<title>${escapeXml(options.title)}</title>
<style nonce="${escapeXml(options.nonce)}">
${options.styles}
</style>
</head>
<body>
${options.body}
<script nonce="${escapeXml(options.nonce)}" src="${escapeXml(options.scriptUri)}"></script>
</body>
</html>`;
}
