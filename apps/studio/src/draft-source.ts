export interface Span { readonly start: number; readonly end: number }
export interface DraftSource {
  readonly text: string;
  readonly fieldRanges?: readonly Span[] | undefined;
}
interface Member {
  readonly name: string;
  readonly start: number;
  readonly value: DraftNode;
}
export type DraftObject = Span & { readonly kind: 'object'; readonly members: readonly Member[]; readonly pointer: string };
export type DraftArray = Span & { readonly kind: 'array'; readonly items: readonly DraftNode[] };
export type DraftNode = DraftObject | DraftArray | (Span & { readonly kind: 'scalar' });

// Index source ranges for form controls. Storage still parses and validates the submitted text.
export function scanDraft(source: string, fieldRanges?: readonly Span[]): DraftObject | undefined {
  const root = scanValue(source, fieldRanges);
  return root?.kind === 'object' ? root : undefined;
}

export function scanValue(source: string, fieldRanges: readonly Span[] = []): DraftNode | undefined {
  if (source.length > 1024 * 1024) return undefined;
  const whitespace = /[ \t\r\n]*/yu;
  const stringToken = /"(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/yu;
  const literal = /(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/yu;
  let position = 0;
  let field = 0;
  function match(pattern: RegExp): string | undefined {
    pattern.lastIndex = position;
    const token = pattern.exec(source)?.[0];
    if (token !== undefined) position = pattern.lastIndex;
    return token;
  }
  function take(value: string): boolean {
    match(whitespace);
    if (source[position] !== value) return false;
    position += 1;
    return true;
  }
  function requireToken(value: string) {
    if (!take(value)) throw new SyntaxError();
  }
  function parse(depth: number, pointer: string): DraftNode {
    if (depth > 64) throw new RangeError();
    const beforeWhitespace = position;
    match(whitespace);
    const pending = fieldRanges[field];
    if (pending !== undefined && pending.start >= beforeWhitespace && pending.start <= position) {
      field += 1;
      position = pending.end;
      return { kind: 'scalar', ...pending };
    }
    const start = position;
    if (take('{')) {
      const members: Member[] = [];
      const names = new Set<string>();
      if (!take('}')) {
        do {
          match(whitespace);
          const keyStart = position;
          const token = match(stringToken);
          if (token === undefined) throw new SyntaxError();
          const name: unknown = JSON.parse(token);
          if (typeof name !== 'string' || names.has(name)) throw new SyntaxError();
          names.add(name);
          requireToken(':');
          members.push({ name, start: keyStart, value: parse(depth + 1, childPointer(pointer, name)) });
        } while (take(','));
        requireToken('}');
      }
      return { kind: 'object', start, end: position, members, pointer };
    }
    if (take('[')) {
      const items: DraftNode[] = [];
      if (!take(']')) {
        do { items.push(parse(depth + 1, childPointer(pointer, String(items.length)))); } while (take(','));
        requireToken(']');
      }
      return { kind: 'array', start, end: position, items };
    }
    const quoted = match(stringToken);
    if (quoted !== undefined) JSON.parse(quoted);
    else if (match(literal) === undefined) throw new SyntaxError();
    return { kind: 'scalar', start, end: position };
  }
  try {
    const root = parse(0, '');
    match(whitespace);
    return position === source.length && field === fieldRanges.length ? root : undefined;
  }
  catch { return undefined; }
}

export function childPointer(parent: string, name: string): string {
  return parent + '/' + name.replaceAll('~', '~0').replaceAll('/', '~1');
}

export function member(parent: DraftNode | undefined, name: string): DraftNode | undefined {
  return parent?.kind === 'object' ? parent.members.find((entry) => entry.name === name)?.value : undefined;
}

export function raw(source: string, span: Span | undefined): string {
  return span === undefined ? '' : source.slice(span.start, span.end);
}

export function readString(source: string, span: Span | undefined): string {
  const value = raw(source, span);
  if (!value.startsWith('"')) return '';
  const decoded: unknown = JSON.parse(value);
  return typeof decoded === 'string' ? decoded : '';
}

function splice(source: string, start: number, end: number, value: string): string {
  return source.slice(0, start) + value + source.slice(end);
}

function replace(source: DraftSource, start: number, end: number, text: string, field?: Span, preserveBefore = false): DraftSource {
  const delta = text.length - (end - start);
  const ranges = source.fieldRanges ?? [];
  const before = ranges.filter((range) => range.end <= start && (range.start < start || preserveBefore));
  const after = ranges.filter((range) => range.start >= end && range.end > end);
  return {
    text: splice(source.text, start, end, text),
    fieldRanges: [...before, ...(field === undefined ? [] : [field]), ...after.map((range) => ({ start: range.start + delta, end: range.end + delta }))],
  };
}

export function writeMember(source: DraftSource, parent: DraftObject, name: string, value: string | undefined, { from = name, track = false }: { from?: string; track?: boolean } = {}): DraftSource {
  function insert(start: number, end: number, value: string, before = '', after = '', preserveBefore = false) {
    const offset = start + before.length;
    return replace(source, start, end, before + value + after, track ? { start: offset, end: offset + value.length } : undefined, preserveBefore);
  }
  const index = parent.members.findIndex((entry) => entry.name === from);
  const existing = parent.members[index];
  if (existing === undefined) {
    if (value === undefined) return source;
    const at = parent.members.at(-1)?.value.end ?? parent.start + 1;
    const prefix = parent.members.length === 0 ? '' : ',';
    return insert(at, at, value, `${prefix}\n${JSON.stringify(name)}: `, '\n', true);
  }
  if (value === undefined) {
    const next = parent.members[index + 1];
    const previous = parent.members[index - 1];
    return next === undefined
      ? replace(source, previous?.value.end ?? existing.start, existing.value.end, '', undefined, previous !== undefined)
      : replace(source, existing.start, next.start, '');
  }
  if (from !== name) return insert(existing.start, existing.value.end, value, `${JSON.stringify(name)}: `);
  return insert(existing.value.start, existing.value.end, value);
}

export function moveElement(source: DraftSource, array: DraftArray, index: number, offset: -1 | 1): DraftSource {
  const moved = array.items[index];
  const neighbor = array.items[index + offset];
  if (moved === undefined || neighbor === undefined) return source;
  const [left, right] = offset > 0 ? [moved, neighbor] : [neighbor, moved];
  const rightShift = left.start - right.start;
  const leftShift = right.end - left.end;
  const fieldRanges = source.fieldRanges?.map((range) => {
    const shift = range.start >= left.start && range.end <= left.end ? leftShift
      : range.start >= right.start && range.end <= right.end ? rightShift : 0;
    return { start: range.start + shift, end: range.end + shift };
  }).sort((a, b) => a.start - b.start);
  return {
    text: splice(source.text, left.start, right.end, raw(source.text, right) + source.text.slice(left.end, right.start) + raw(source.text, left)),
    fieldRanges,
  };
}
