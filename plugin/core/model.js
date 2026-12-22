// Offsets throughout this module refer to the source, including frontmatter.
const lineBreak = /\r\n?|\n/g;
const blank = line => /^[ \t]*$/.test(line);
const rule = /^(?:-(?:[ \t]*-){2,}|\*(?:[ \t]*\*){2,}|_(?:[ \t]*_){2,})[ \t]*$/;
const idOf = line => 'l' + line;

// Index matching delimiters once. An unfinished link or code span must not
// trigger another scan of the rest of a potentially very long source line.
function inlineEnds(raw) {
  const ends = new Map();
  const parens = [];
  const brackets = [];
  const ticks = new Map();
  for (const match of raw.matchAll(/\\.|`+|[()[\]]/g)) {
    const [token] = match;
    const i = match.index;
    if (token === '(') parens.push(i);
    if (token === '[') brackets.push(i);
    if (token === ')' && parens.length) ends.set(parens.pop(), i);
    if (token === ']' && brackets.length) ends.set(brackets.pop(), i);
    if (token[0] === '`') {
      if (ticks.has(token.length)) ends.set(ticks.get(token.length), i);
      ticks.set(token.length, i);
    }
  }
  return ends;
}

/** Display text, never HTML. Leave escapes and code span contents literal. */
export function plainLabel(raw) {
  if (!/[\\`*_~\[]/.test(raw)) return raw.trim();
  const ends = inlineEnds(raw);
  const parts = [];
  const links = [];
  const emphasis = [];
  const tokens = /\\[!-/:-@\[-`{-~]|`+|!?\[|\]|\*+|_+|~~/g;
  let start = 0;
  let match;
  while ((match = tokens.exec(raw))) {
    const [token] = match;
    parts.push(raw.slice(start, match.index));
    start = tokens.lastIndex;
    if (token[0] === '\\') {
      parts.push(token[1]);
    } else if (token[0] === '`') {
      const end = ends.get(match.index);
      if (end === undefined) parts.push(token);
      else {
        const code = raw.slice(start, end);
        parts.push(/^ .* $/.test(code) && code.trim() ? code.slice(1, -1) : code);
        start = tokens.lastIndex = end + token.length;
      }
    } else if (token.endsWith('[')) {
      links.push(parts.length);
      parts.push(token);
    } else if (token === ']') {
      const opening = links.pop();
      const end = ends.get(start);
      if (opening === undefined || end === undefined || raw[start] === '`') parts.push(token);
      else {
        parts[opening] = '';
        start = tokens.lastIndex = end + 1;
      }
    } else {
      const before = raw[match.index - 1] || ' ';
      const after = raw[start] || ' ';
      // Inspect up to two UTF-16 units on each side for non-BMP letters.
      const insideWord = token[0] === '_' &&
        /[\p{L}\p{M}\p{N}]$/u.test(raw.slice(Math.max(0, match.index - 2), match.index)) &&
        /^[\p{L}\p{M}\p{N}]/u.test(raw.slice(start, start + 2));
      // A run such as *** can close both nested italic and bold spans.
      let remaining = token;
      while (!insideWord && !/\s/.test(before) && remaining &&
             parts[emphasis.at(-1)]?.[0] === token[0]) {
        const index = emphasis.at(-1);
        const used = Math.min(parts[index].length, remaining.length);
        parts[index] = parts[index].slice(used);
        remaining = remaining.slice(used);
        if (!parts[index]) emphasis.pop();
      }
      if (remaining) {
        if (!insideWord && !/\s/.test(after)) emphasis.push(parts.length);
        parts.push(remaining);
      }
    }
  }
  parts.push(raw.slice(start));
  return parts.join('').trim();
}

function columns(indent) {
  let width = 0;
  for (const c of indent) width += c === '\t' ? 4 - width % 4 : 1;
  return width;
}

// Keep the label's exact bounds so renaming never reconstructs the marker,
// checkbox, closing hashes, or surrounding whitespace.
function readMarker(line) {
  const match = /^([ \t]*)(#{1,6}|[-+*]|\d{1,9}[.)])(?=[ \t]|$)([ \t]*)/.exec(line);
  if (!match) return null;
  const [, indent, marker] = match;
  const heading = marker[0] === '#';
  if (!heading && rule.test(line.slice(indent.length))) return null;
  const markerEnd = columns(indent) + marker.length;
  const padding = columns(match[0]) - markerEnd;
  const blockStart = match[0].length;
  // More than four spaces after a marker starts indented code. A checkbox
  // belongs to the block's text, so only the label skips past it.
  const code = !heading && padding > 4;
  const content = markerEnd + (code || blockStart === line.length ? 1 : padding);
  let start = blockStart;
  let task = null;
  let checkbox = -1;
  let end = line.trimEnd().length;
  if (heading) {
    let i = end;
    while (i > start && line[i - 1] === '#') i--;
    if (i < end && /[ \t]/.test(line[i - 1])) end = line.slice(0, i).trimEnd().length;
  } else if (!code) {
    const box = /^\[([ xX])\](?=[ \t]|$)[ \t]*/.exec(line.slice(start));
    if (box) {
      checkbox = start + 1;
      task = box[1] === ' ' ? 'todo' : 'done';
      start += box[0].length;
    }
  }
  end = Math.max(start, end);
  return { indent, marker, heading, task, checkbox, start, end, content, blockStart, code };
}

function openingFence(body) {
  const run = /^(`{3,}|~{3,})/.exec(body)?.[0];
  if (!run || (run[0] === '`' && body.includes('`', run.length))) return null;
  return run;
}

function itemFence(line, info) {
  return info.code ? null : openingFence(line.slice(info.blockStart));
}

function isParagraph(body) {
  return body.length > 0 && !rule.test(body) && !/^(?:>|#{1,6}(?:[ \t]|$))/.test(body);
}

function frontmatterEnd(lines) {
  if (/^---[ \t]*$/.test(lines[0])) {
    for (let i = 1; i < lines.length; i++) {
      if (/^(---|\.\.\.)[ \t]*$/.test(lines[i])) return i;
    }
  }
  return -1;
}

function parse(text, trackRows = false) {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const lines = text.slice(bom.length).split(lineBreak);
  const lineCount = lines.length;
  // A terminal newline ends a row. It does not create an extra editable row.
  if (lines.at(-1) === '') lines.pop();
  const nodes = [];
  const roots = [];
  const byLine = {};
  const headings = [];
  const lists = [];
  const owners = trackRows ? [] : null;
  const codeRows = trackRows ? new Uint8Array(lines.length) : null;
  let fence = null;
  let implicitClose = false;
  let paragraph = false;
  let lastContent = -1;

  // During editing, retain the enclosing item/section for prose as well as
  // for nodes. Counting nodes alone misses a paragraph absorbed by a neighbor.
  function consume(line, code = false) {
    lastContent = line;
    if (trackRows) {
      owners[line] = lists.at(-1)?.node.line ?? headings.at(-1)?.line ?? null;
      codeRows[line] = Number(code);
    }
  }

  function closeLists(indent) {
    while (lists.length && lists.at(-1).content > indent) {
      lists.pop().node.endLine = lastContent;
    }
  }

  for (let line = frontmatterEnd(lines) + 1; line < lines.length; line++) {
    const source = lines[line];
    if (blank(source)) {
      // An empty marker followed immediately by a blank cannot take a
      // subsequent block, even if that block reaches its content column.
      const item = lists.at(-1);
      if (item?.empty && item.node.line === line - 1) lists.pop();
      paragraph = false;
      continue;
    }
    const leading = /^[ \t]*/.exec(source)[0];
    const body = source.slice(leading.length);
    const indent = columns(leading);
    const base = lists.at(-1)?.content ?? 0;
    // A list-contained fence ends when the enclosing item ends. An indented
    // code line (four extra columns) cannot open or close a fenced block.
    if (fence && indent >= fence.base) {
      const closer = /^(`{3,}|~{3,})[ \t]*$/.exec(body);
      if (indent < fence.base + 4 && closer?.[1].startsWith(fence.run)) fence = null;
      consume(line, true);
      continue;
    }
    if (fence) {
      implicitClose = true;
      fence = null;
    }
    // At four extra columns a marker is either literal paragraph text or
    // indented code. Neither case starts an editable item or fence.
    if (indent >= base + 4) {
      consume(line, !paragraph);
      continue;
    }
    const info = readMarker(source);
    const run = openingFence(body);
    // Only a live paragraph accepts lazy continuations. A new ordered list
    // starting above 1 cannot interrupt it inside the same container.
    const continuation = !info && !run && isParagraph(body);
    if (paragraph && (continuation || (indent >= base && info &&
        /^\d/.test(info.marker) && parseInt(info.marker, 10) !== 1))) {
      consume(line);
      continue;
    }

    // Resolve ownership before consuming this line. A single-column indent
    // following "- x" is top-level, as are two columns following "1. x".
    closeLists(indent);
    paragraph = false;
    const container = lists.at(-1)?.content ?? 0;
    if (indent >= container + 4) {
      consume(line, true);
      continue;
    }
    if (!info || (info.heading && lists.length)) {
      if (run) fence = { run, base: container };
      paragraph = continuation;
      consume(line, !!run);
      continue;
    }
    const { heading, marker, start, end, task } = info;
    if (heading) {
      while (headings.length && headings.at(-1).level >= marker.length) {
        headings.pop().endLine = lastContent;
      }
    } else {
      const opener = itemFence(source, info);
      if (opener) fence = { run: opener, base: info.content };
      paragraph = !opener && !info.code && isParagraph(source.slice(info.blockStart));
    }
    const parent = lists.at(-1)?.node ?? headings.at(-1);
    const rawLabel = source.slice(start, end);
    const node = {
      id: idOf(line), line, endLine: line, kind: heading ? 'heading' : 'list',
      level: heading ? marker.length : lists.length + 1,
      label: plainLabel(rawLabel), rawLabel, task, children: [],
      parentId: parent?.id ?? null,
    };
    nodes.push(node);
    byLine[line] = node;
    (parent?.children ?? roots).push(node);
    consume(line, !!fence || info.code);
    if (heading) headings.push(node);
    else lists.push({ node, content: info.content, empty: info.blockStart === source.length });
  }
  closeLists(0);
  for (const node of headings) node.endLine = lastContent;
  return { nodes, roots, byLine, lines, lineCount, bom, fence, implicitClose, lastContent, owners, codeRows };
}

/** Analyze the complete source. endLine is inclusive and excludes trailing gaps. */
export function analyzeOutline(text) {
  const { nodes, byLine, lineCount } = parse(text);
  const stats = {
    chars: text.length, words: 0, lines: lineCount,
    headings: 0, tasks: 0, done: 0, readingMinutes: 0,
  };
  for (const n of nodes) {
    if (n.kind === 'heading') stats.headings++;
    if (n.task) stats.tasks++;
    if (n.task === 'done') stats.done++;
  }
  // Count Han characters separately, including inside mixed Chinese/Latin text.
  const word = /\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}])+/gu;
  while (word.test(text)) stats.words++;
  stats.readingMinutes = Math.ceil(stats.words / 200);
  return { nodes, byLine, stats };
}

function lookup(doc, id) {
  if (typeof id !== 'string' || !/^l(0|[1-9]\d*)$/.test(id)) return null;
  return doc.byLine[id.slice(1)] ?? null;
}

export function getNode(text, nodeId) {
  return typeof text === 'string' ? lookup(parse(text), nodeId) : null;
}

const failure = error => ({ ok: false, error });
const validLabel = label => typeof label === 'string' && !/[\r\n\u2028\u2029]/.test(label);

// Structural commands map old row numbers to their positions in the proposal.
// Every surviving row must still have its original owner (also relocated).
function validateEdit(doc, output, selected) {
  const after = parse(output, true);
  if (!doc.fence && after.fence) return failure('UNCLOSED_FENCE');
  if (after.nodes.length !== doc.expectedNodes || (selected !== null && !after.byLine[selected])) {
    return failure(doc.implicitClose ? 'UNCLOSED_FENCE' : 'UNSAFE_EDIT');
  }
  if (doc.targetParent !== undefined && after.byLine[selected].parentId !== doc.targetParent) {
    return failure('NO_PARENT');
  }
  if (!doc.remap) return;
  for (let i = 0; i < doc.owners.length; i++) {
    const owner = doc.owners[i];
    if (owner === undefined) continue; // Blank line or frontmatter.
    const pos = doc.remap(i);
    if (pos === null) continue; // Deliberately removed subtree.
    const expected = owner === null ? null : doc.remap(owner);
    if (doc.codeRows[i] !== after.codeRows[pos] ||
        doc.byLine[i]?.kind !== after.byLine[pos]?.kind || after.owners[pos] !== expected) {
      return failure('UNSAFE_EDIT');
    }
  }
}

// Commands mutate only this private, single-use copy of the rows. Store line
// separators independently, so changing a label never normalizes a mixed file.
function edit(text, id, change, allowRoot = false) {
  if (typeof text !== 'string') return failure('INVALID_TEXT');
  const doc = parse(text, true);
  const node = lookup(doc, id);
  if (!node && !(allowRoot && (id === null || id === 'root'))) return failure('INVALID_NODE');
  doc.endings = text.match(lineBreak) ?? [];
  doc.expectedNodes = doc.nodes.length;
  const selected = change(doc, node);
  if (selected?.ok === false) return selected;
  const output = doc.lines.map((line, i) => line + (doc.endings[i] ?? '')).join('');
  const rejected = validateEdit(doc, output, selected);
  if (rejected) return rejected;
  return { ok: true, text: doc.bom + output, nodeId: selected === null ? null : idOf(selected) };
}

function neighbor(doc, node, offset) {
  const siblings = lookup(doc, node.parentId)?.children ?? doc.roots;
  return siblings[siblings.indexOf(node) + offset];
}

export function renameNode(text, nodeId, newLabel) {
  if (!validLabel(newLabel)) return failure('INVALID_LABEL');
  return edit(text, nodeId, (doc, node) => {
    const { lines } = doc;
    const old = lines[node.line];
    const original = readMarker(old);
    const { start, end, heading } = original;
    const prefix = old.slice(0, start);
    const suffix = old.slice(end);
    const left = newLabel && !/[ \t]$/.test(prefix) ? ' ' : '';
    const right = newLabel && suffix.startsWith('#') ? ' ' : '';
    const next = prefix + left + newLabel + right + suffix;
    // A thematic break or a newly opened code block would erase editable items.
    const info = readMarker(next);
    if (!info || (!heading && itemFence(old, original) !== itemFence(next, info))) {
      return failure('INVALID_LABEL');
    }
    lines[node.line] = next;
    doc.remap = i => i;
    return node.line;
  });
}

export function setTask(text, nodeId, done) {
  if (typeof done !== 'boolean') return failure('INVALID_DONE');
  return edit(text, nodeId, ({ lines }, node) => {
    if (!node.task) return failure('NOT_TASK');
    const line = lines[node.line];
    const { checkbox } = readMarker(line);
    if ((node.task === 'done') !== done) {
      lines[node.line] = line.slice(0, checkbox) + (done ? 'x' : ' ') + line.slice(checkbox + 1);
    }
    return node.line;
  });
}

function siblingPrefix(info) {
  const { indent, marker, task } = info;
  let next = marker;
  if (/^\d/.test(marker)) {
    const digits = marker.slice(0, -1);
    const number = String(Number(digits) + 1);
    next = number.padStart(digits.length, '0') + marker.at(-1);
  }
  return indent + next + (task ? ' [ ] ' : ' ');
}

function childPrefix(doc, node) {
  if (!node) return doc.roots.at(-1)?.kind === 'list' ? '- ' : '# ';
  if (node.kind === 'heading') {
    // Markmap treats headings and loose lists as competing children of a
    // section: adding a sub-heading after list items makes those visible
    // bullets disappear from the canvas. Grow the existing list instead.
    const onlyLists = node.children.length > 0 && node.children.every(child => child.kind === 'list');
    if (onlyLists) return readMarker(doc.lines[node.children[0].line]).indent + '- ';
    return node.level < 6 ? '#'.repeat(node.level + 1) + ' ' : '- ';
  }
  // Only real children can supply indentation. A dedented item is a sibling.
  const previous = node.children.at(-1);
  if (previous) return readMarker(doc.lines[previous.line]).indent + '- ';
  const info = readMarker(doc.lines[node.line]);
  return info.indent + ' '.repeat(info.content - columns(info.indent)) + '- ';
}

function insert(doc, node, prefix, label) {
  const { lines, endings } = doc;
  const at = node ? node.endLine + 1 : lines.length;
  if (doc.fence && at > doc.lastContent) return failure('UNCLOSED_FENCE');
  const row = prefix + label;
  const info = readMarker(row);
  if (!info || (!info.heading && itemFence(row, info))) return failure('INVALID_LABEL');
  const before = info.heading || doc.byLine[at - 1]?.kind === 'heading';
  const after = info.heading || doc.byLine[at]?.kind === 'heading';
  const rows = [];
  if (before && at > 0 && !blank(lines[at - 1])) rows.push('');
  const selected = at + rows.length;
  rows.push(row);
  if (after && at < lines.length && !blank(lines[at])) rows.push('');
  const eol = endings[at - 1] ?? endings[0] ?? '\n';
  // A first row in an empty file has neither a preceding nor a final EOL.
  if (lines.length) endings.splice(at, 0, ...rows.map(() => eol));
  lines.splice(at, 0, ...rows);
  doc.remap = i => i < at ? i : i + rows.length;
  doc.expectedNodes++;
  return selected;
}

export function addChild(text, nodeId, label) {
  if (!validLabel(label)) return failure('INVALID_LABEL');
  return edit(text, nodeId, (doc, node) => {
    doc.targetParent = node?.id ?? null;
    return insert(doc, node, childPrefix(doc, node), label);
  }, true);
}

export function addSibling(text, nodeId, label) {
  if (!validLabel(label)) return failure('INVALID_LABEL');
  return edit(text, nodeId, (doc, node) => {
    const info = readMarker(doc.lines[node.line]);
    doc.targetParent = node.parentId;
    return insert(doc, node, siblingPrefix(info), label);
  });
}

export function removeNode(text, nodeId) {
  return edit(text, nodeId, (doc, node) => {
    const { lines, endings } = doc;
    let start = node.line;
    let end = node.endLine + 1;
    // Collapse two adjacent gaps into one. Never join an independent paragraph
    // to the item above it, where it could become a lazy continuation.
    while (end < lines.length && blank(lines[end])) end++;
    if (end === lines.length) {
      while (start > 0 && blank(lines[start - 1])) start--;
    } else if (start > 0 && !blank(lines[start - 1])) {
      end = node.endLine + 1;
    }
    const count = end - start;
    for (let i = node.line; i <= node.endLine; i++) {
      if (doc.byLine[i]) doc.expectedNodes--;
    }
    const next = neighbor(doc, node, 1);
    const fallback = neighbor(doc, node, -1) ?? lookup(doc, node.parentId);
    const lastUnterminated = end === lines.length && endings.length < lines.length;
    endings.splice(Math.max(0, start - Number(lastUnterminated)), count);
    lines.splice(start, count);
    // A pair of thematic breaks exposed at the beginning must not suddenly
    // turn the intervening document into YAML.
    const pad = start === 0 && frontmatterEnd(lines) >= 0;
    if (pad) {
      lines.unshift('');
      endings.unshift(endings[0]);
    }
    doc.remap = i => i < start ? i : i < end ? null : i - count + Number(pad);
    return next ? doc.remap(next.line) : fallback?.line ?? null;
  });
}

function changeHeadingLevel(doc, node, delta) {
  for (let i = node.line; i <= node.endLine; i++) {
    const current = doc.byLine[i];
    if (current?.kind !== 'heading') continue;
    const level = current.level + delta;
    if (level < 1 || level > 6) return failure('LEVEL_LIMIT');
    doc.lines[i] = doc.lines[i].replace(/#+/, '#'.repeat(level));
  }
  return node.line;
}

function shiftList(doc, node, delta) {
  const { lines } = doc;
  if (delta > 0) {
    const prev = neighbor(doc, node, -1);
    if (prev?.kind !== 'list') return failure('NO_PARENT');
    if (!lines.slice(prev.endLine + 1, node.line).every(blank)) return failure('NO_PARENT');
    const targetColumn = columns(readMarker(lines[node.line]).indent) + 2;
    if (targetColumn < readMarker(lines[prev.line]).content) return failure('NO_PARENT');
    doc.targetParent = prev.id;
  } else if (columns(readMarker(lines[node.line]).indent) < 2) {
    return failure('LEVEL_LIMIT');
  }
  for (let i = node.line; i <= node.endLine; i++) {
    if (blank(lines[i])) continue;
    const indent = /^[ \t]*/.exec(lines[i])[0];
    // Add after existing tabs so tab stops don't absorb the new spaces.
    const shifted = delta > 0 ? indent + '  ' : indent.endsWith('  ')
      ? indent.slice(0, -2) : ' '.repeat(Math.max(0, columns(indent) - 2));
    lines[i] = shifted + lines[i].slice(indent.length);
  }
  return node.line;
}

function shift(text, nodeId, delta) {
  return edit(text, nodeId, (doc, node) => node.kind === 'heading'
    ? changeHeadingLevel(doc, node, delta)
    : shiftList(doc, node, delta));
}

export function promoteNode(text, nodeId) {
  return shift(text, nodeId, -1);
}

export function demoteNode(text, nodeId) {
  return shift(text, nodeId, 1);
}

export function moveNode(text, nodeId, direction) {
  if (direction !== -1 && direction !== 1) return failure('INVALID_DIRECTION');
  return edit(text, nodeId, (doc, node) => {
    const other = neighbor(doc, node, direction);
    if (!other) return failure('NO_SIBLING');
    if (other.kind !== node.kind || other.level !== node.level) return failure('UNSAFE_MOVE');
    const [a, b] = direction === 1 ? [node, other] : [other, node];
    if (doc.fence && b.endLine === doc.lastContent) return failure('UNCLOSED_FENCE');
    const { lines, endings } = doc;
    const first = lines.slice(a.line, a.endLine + 1);
    const gap = lines.slice(a.endLine + 1, b.line);
    const second = lines.slice(b.line, b.endLine + 1);
    doc.lines = lines.slice(0, a.line).concat(second, gap, first, lines.slice(b.endLine + 1));
    // Move internal separators with each block, leaving the separators at
    // the two boundaries in place, including a possible missing final EOL.
    doc.endings = endings.slice(0, a.line).concat(
      endings.slice(b.line, b.endLine), endings.slice(a.endLine, b.line),
      endings.slice(a.line, a.endLine), endings.slice(b.endLine),
    );
    doc.remap = i => {
      if (i < a.line || i > b.endLine) return i;
      if (i <= a.endLine) return i + second.length + gap.length;
      if (i < b.line) return i + second.length - first.length;
      return i - first.length - gap.length;
    };
    return doc.remap(node.line);
  });
}
