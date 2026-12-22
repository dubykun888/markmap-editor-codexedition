// HTML textareas expose LF-only values and selections in UTF-16 code units.
// Keep that representation local to the editor. Drafts and history stay verbatim.
export function textareaValue(source: string): string {
  return source.replace(/\r\n?/g, '\n');
}

function sourceOffset(source: string, offset: number): number {
  for (let cr = source.indexOf('\r\n'); cr >= 0 && cr < offset; cr = source.indexOf('\r\n', cr + 2)) {
    offset++;
  }
  return offset;
}

function lineEndingAt(source: string, position: number): string {
  const next = source.slice(position).match(/\r\n?|\n/);
  if (next) return next[0];
  const prev = Math.max(source.lastIndexOf('\n'), source.lastIndexOf('\r'));
  if (prev < 0) return '\n';
  return source[prev] === '\n' && source[prev - 1] === '\r' ? '\r\n' : source[prev];
}

// Deleting "x" from "\rx\n" must still leave two visible breaks. Track only
// the last chunk to avoid rescanning a growing string on multi-line edits.
function sourceBuilder(prefix: string) {
  let endsCR = prefix.endsWith('\r');
  return {
    text: prefix,
    add(chunk: string) {
      if (!chunk) return;
      if (endsCR && chunk.startsWith('\n')) this.text += '\r';
      this.text += chunk;
      endsCR = chunk.endsWith('\r');
    },
  };
}

export function applyTextareaInput(source: string, before: string, after: string, caret: number): string {
  if (!source.includes('\r')) return after;
  if (before === after) return source;

  // Anchor the common suffix at the new caret first. This disambiguates e.g.
  // backspacing one of two adjacent blank lines with different separators.
  const delta = after.length - before.length;
  let end = before.length;
  let start = 0;
  while (end > 0 && end + delta > caret && before[end - 1] === after[end + delta - 1]) end--;
  const limit = Math.min(end, end + delta);
  while (start < limit && before[start] === after[start]) start++;
  while (end > start && end + delta > start && before[end - 1] === after[end + delta - 1]) end--;

  const from = sourceOffset(source, start);
  const to = sourceOffset(source, end);
  const inserted = after.slice(start, end + delta);
  const output = sourceBuilder(source.slice(0, from));
  if (inserted.includes('\n')) {
    const endings = source.slice(from, to).matchAll(/\r\n?|\n/g);
    const eol = lineEndingAt(source, from);
    const lines = inserted.split('\n');
    output.add(lines[0]);
    for (let i = 1; i < lines.length; i++) {
      output.add(endings.next().value?.[0] ?? eol);
      output.add(lines[i]);
    }
  } else {
    output.add(inserted);
  }
  output.add(source.slice(to));
  return output.text;
}

export type FormatAction =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bold'
  | 'italic'
  | 'code'
  | 'ul'
  | 'ol'
  | 'task'
  | 'link'
  | 'quote'
  | 'fence';

type TextAction = FormatAction | 'indent' | 'outdent';
interface TextEdit { text: string; start: number; end: number }

export function applyTextareaAction(
  source: string, start: number, end: number, action: TextAction
): TextEdit {
  // Formatting a first line must leave a file signature at the very start.
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  const value = source.slice(bom.length);
  const from = sourceOffset(value, Math.max(0, start - bom.length));
  const to = sourceOffset(value, Math.max(0, end - bom.length));
  const result = editSource(value, from, to, action);
  const domStart = bom.length + textareaValue(result.text.slice(0, result.start)).length;
  const domEnd = domStart + textareaValue(result.text.slice(result.start, result.end)).length;
  return { text: bom + result.text, start: domStart, end: domEnd };
}

function editSource(value: string, selStart: number, selEnd: number, action: TextAction): TextEdit {
  const selected = value.slice(selStart, selEnd);

  const wrapInline = (before: string, after: string, placeholder: string) => {
    const body = selected || placeholder;
    const output = sourceBuilder(value.slice(0, selStart) + before + body);
    output.add(after);
    output.add(value.slice(selEnd));
    const start = selStart + before.length;
    return { text: output.text, start, end: start + body.length };
  };

  const mapLines = (transform: (line: string, index: number) => string) => {
    const lineStart = selStart === 0 ? 0 : 1 + Math.max(
      value.lastIndexOf('\n', selStart - 1), value.lastIndexOf('\r', selStart - 1)
    );
    const breakAt = value.slice(selEnd).search(/[\r\n]/);
    const blockEnd = breakAt < 0 ? value.length : selEnd + breakAt;
    const parts = value.slice(lineStart, blockEnd).split(/(\r\n?|\n)/);
    let firstDelta = 0;
    const output = sourceBuilder(value.slice(0, lineStart));
    let lastStart = lineStart;
    // Captured separators stay in the odd slots, including mixed endings.
    for (let i = 0; i < parts.length; i += 2) {
      if (i > 0) output.add(parts[i - 1]);
      lastStart = output.text.length;
      const changed = transform(parts[i], i / 2);
      if (i === 0) firstDelta = changed.length - parts[i].length;
      output.add(changed);
    }
    const end = Math.max(lastStart, output.text.length - (blockEnd - selEnd));
    output.add(value.slice(blockEnd));
    return {
      text: output.text,
      start: Math.max(lineStart, selStart + firstDelta),
      end,
    };
  };

  switch (action) {
    case 'indent':
      if (selStart === selEnd) return wrapInline('  ', '', '');
      return mapLines((line) => '  ' + line);
    case 'outdent':
      return mapLines((line) => line.replace(/^(?: {1,2}|\t)/, ''));
    case 'h1':
    case 'h2':
    case 'h3': {
      const prefix = '#'.repeat(Number(action[1])) + ' ';
      return mapLines((line, i) => {
        if (i > 0) return line;
        const stripped = line.replace(/^#{1,6}[ \t]+/, '');
        return line.startsWith(prefix) ? stripped : prefix + stripped;
      });
    }
    case 'bold':
      return wrapInline('**', '**', '加粗文本');
    case 'italic':
      return wrapInline('*', '*', '斜体文本');
    case 'code':
      return wrapInline('`', '`', 'code');
    case 'ul':
      return mapLines((line) => '- ' + line);
    case 'ol':
      return mapLines((line, i) => `${i + 1}. ${line}`);
    case 'task':
      return mapLines((line) => '- [ ] ' + line);
    case 'quote':
      return mapLines((line) => '> ' + line);
    case 'link': {
      const label = selected || '链接文字';
      const insertion = `[${label}](https://)`;
      const text = value.slice(0, selStart) + insertion + value.slice(selEnd);
      const urlStart = selStart + label.length + 3;
      return { text, start: urlStart, end: urlStart + 8 };
    }
    case 'fence': {
      const lead = lineEndingAt(value, selStart);
      const trail = lineEndingAt(value, selEnd);
      const before = (selStart && !/[\r\n]/.test(value[selStart - 1]) ? lead : '') + '```text' + lead;
      const after = trail + '```' + (selEnd < value.length && !/[\r\n]/.test(value[selEnd]) ? trail : '');
      return wrapInline(before, after, '代码内容');
    }
  }
}
