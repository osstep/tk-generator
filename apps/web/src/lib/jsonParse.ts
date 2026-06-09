export type JsonParseResult =
  | { ok: true; value: unknown }
  | { ok: false; message: string; line: number; column: number; offset: number };

function offsetFromLineColumn(text: string, line: number, column: number): number {
  let offset = 0;
  let currentLine = 1;
  while (currentLine < line && offset < text.length) {
    if (text.charCodeAt(offset) === 10) currentLine++;
    offset++;
  }
  return Math.min(offset + Math.max(0, column - 1), text.length);
}

function lineColumnFromOffset(text: string, offset: number): { line: number; column: number } {
  const bounded = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < bounded; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastNewline = i;
    }
  }
  return { line, column: bounded - lastNewline };
}

export function parseJsonWithLocation(text: string): JsonParseResult {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);

    let offset: number | null = null;

    const lineColMatch = raw.match(/line\s+(\d+)\s+column\s+(\d+)/i);
    if (lineColMatch) {
      const line = Number(lineColMatch[1]);
      const column = Number(lineColMatch[2]);
      offset = offsetFromLineColumn(text, line, column);
    } else {
      const posMatch = raw.match(/position\s+(\d+)/i);
      if (posMatch) offset = Number(posMatch[1]);
    }

    if (offset == null) offset = 0;
    const { line, column } = lineColumnFromOffset(text, offset);

    return { ok: false, message: raw, line, column, offset };
  }
}
