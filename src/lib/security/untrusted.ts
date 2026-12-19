const SENTINEL = 'untrusted_tool_data';

export function sanitizeToolName(toolName: string | undefined): string {
  const cleaned = (toolName || 'tool').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  return cleaned || 'tool';
}

export function neutralizeUntrustedMarkup(content: string): string {
  return content
    .replace(new RegExp(`</?\\s*${SENTINEL}\\b`, 'gi'), '[filtered-tag]')
    .replace(/</g, '\uFF1C');
}

export function wrapUntrustedToolData(toolName: string | undefined, content: string): string {
  const safeName = sanitizeToolName(toolName);
  const body = neutralizeUntrustedMarkup(content || '');
  return `<${SENTINEL} tool="${safeName}">\n${body}\n</${SENTINEL}>`;
}

export function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
