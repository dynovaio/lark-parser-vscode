const XML_ESCAPE_MAP: Readonly<Record<string, string>> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
};

export function escapeXml(text: string): string {
    return String(text).replace(/[&<>"']/g, (char) => XML_ESCAPE_MAP[char] ?? char);
}

export function dotQuote(text: string): string {
    const escaped = String(text)
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\r/g, '\\r')
        .replace(/\n/g, '\\n');
    return `"${escaped}"`;
}

export function estimateTextWidth(text: string, charWidth = 7.4, padding = 0): number {
    return Math.ceil(String(text).length * charWidth + padding);
}

export function formatAttrs(attrs: Readonly<Record<string, string | number | undefined>>): string {
    const parts: string[] = [];
    for (const [key, value] of Object.entries(attrs)) {
        if (value !== undefined) {
            parts.push(`${key}="${escapeXml(String(value))}"`);
        }
    }
    return parts.join(' ');
}

export function svgEl(
    tag: string,
    attrs: Readonly<Record<string, string | number | undefined>>,
    children?: string
): string {
    const attrText = formatAttrs(attrs);
    if (children === undefined) {
        return `<${tag} ${attrText}/>`;
    }
    return `<${tag} ${attrText}>${children}</${tag}>`;
}

export function svgText(
    x: number,
    y: number,
    text: string,
    attrs: Readonly<Record<string, string | number | undefined>> = {}
): string {
    return svgEl('text', { x: round(x), y: round(y), ...attrs }, escapeXml(text));
}

export function round(value: number): number {
    return Math.round(value * 10) / 10;
}

export function formatRangeTitle(startLine: number, startChar: number): string {
    return `${startLine + 1}:${startChar + 1}`;
}
