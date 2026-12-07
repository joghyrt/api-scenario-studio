interface Span { readonly start: number; readonly end: number }
interface Member {
  readonly name: string;
  readonly start: number;
  readonly value: DraftNode;
}
export type DraftObject = Span & { readonly kind: 'object'; readonly members: readonly Member[] };
export type DraftArray = Span & { readonly kind: 'array'; readonly items: readonly DraftNode[] };
export type DraftNode = DraftObject | DraftArray | (Span & { readonly kind: 'scalar' });

// Index source ranges for form controls. Storage still parses and validates the submitted text.
export function scanDraft(source: string): DraftObject | undefined {
  if (source.length > 1024 * 1024) return undefined;
  const whitespace = /[ \t\r\n]*/yu;
  const stringToken = /"(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/yu;
  const literal = /(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/yu;
  let position = 0;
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
  function parse(depth: number): DraftNode {
    if (depth > 64) throw new RangeError();
    match(whitespace);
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
          members.push({ name, start: keyStart, value: parse(depth + 1) });
        } while (take(','));
        requireToken('}');
      }
      return { kind: 'object', start, end: position, members };
    }
    if (take('[')) {
      const items: DraftNode[] = [];
      if (!take(']')) {
        do { items.push(parse(depth + 1)); } while (take(','));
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
    const root = parse(0);
    match(whitespace);
    return position === source.length && root.kind === 'object' ? root : undefined;
  }
  catch { return undefined; }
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

export function writeMember(source: string, parent: DraftObject, name: string, value: string | undefined, from = name): string {
  const index = parent.members.findIndex((entry) => entry.name === from);
  const existing = parent.members[index];
  if (existing === undefined) {
    if (value === undefined) return source;
    const at = parent.members.at(-1)?.value.end ?? parent.start + 1;
    const prefix = parent.members.length === 0 ? '' : ',';
    return splice(source, at, at, `${prefix}\n${JSON.stringify(name)}: ${value}\n`);
  }
  if (value === undefined) {
    const next = parent.members[index + 1];
    const previous = parent.members[index - 1];
    return next === undefined
      ? splice(source, previous?.value.end ?? existing.start, existing.value.end, '')
      : splice(source, existing.start, next.start, '');
  }
  if (from !== name) return splice(source, existing.start, existing.value.end, `${JSON.stringify(name)}: ${value}`);
  return splice(source, existing.value.start, existing.value.end, value);
}

export function moveElement(source: string, array: DraftArray, index: number, offset: -1 | 1): string {
  const moved = array.items[index];
  const neighbor = array.items[index + offset];
  if (moved === undefined || neighbor === undefined) return source;
  const [left, right] = offset > 0 ? [moved, neighbor] : [neighbor, moved];
  return splice(source, left.start, right.end, raw(source, right) + source.slice(left.end, right.start) + raw(source, left));
}
