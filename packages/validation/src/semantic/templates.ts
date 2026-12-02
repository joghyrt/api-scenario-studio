import type { StringTemplate, TargetTemplate, TemplateLookup, TemplateNode } from '@api-scenario-studio/model';
import { appendToken, diagnostic, redact } from '../diagnostics.js';
import type { DiagnosticPath, ValidationDiagnostic } from '../diagnostics.js';
import { pathPart, validSegment } from './http-target.js';
import { compactBytes, HEADER_TEXT, noControls, pointer, queryName, scalarText, TARGET_BYTES, utf8Bytes, variableName } from './primitives.js';

export type TemplateScope =
  | { readonly captures: ReadonlySet<string> }
  | { readonly pathVariables: ReadonlySet<string> | undefined };

type StringContext = 'json' | 'text' | 'header' | 'path' | 'query';
type Issues<T = undefined> = Generator<ValidationDiagnostic, T>;

function* lookupIssues(
  lookup: TemplateLookup,
  at: DiagnosticPath,
  scope: TemplateScope,
  context: StringContext | 'value',
): Issues {
  const source = lookup.source;
  if ('captures' in scope && source !== 'fixture' && source !== 'run') {
    yield diagnostic('INVALID_TEMPLATE', appendToken(at, 'source'));
  }

  const parsed = pointer(lookup.pointer);
  const position = appendToken(at, 'pointer');
  if (parsed.issue !== undefined) {
    yield diagnostic(parsed.issue, position);
  } else if (source !== 'state' && source !== 'fixture') {
    const [first, second] = parsed.tokens;
    if (source === 'request.query') {
      const badName = first === undefined ? 'INVALID_TEMPLATE' : queryName(first);
      if (badName !== undefined || (second === undefined && context !== 'value') ||
        (second !== undefined && !/^(?:0|[1-9][0-9]*)$/.test(second)) || parsed.tokens.length > 2) {
        yield diagnostic(badName === 'UNSAFE_PROPERTY' ? badName : 'INVALID_TEMPLATE', position);
      }
    } else {
      const badName = first === undefined ? 'INVALID_TEMPLATE' : variableName(first);
      if (badName !== undefined ||
        (source === 'run' && 'captures' in scope && first !== undefined && !scope.captures.has(first)) ||
        (source === 'request.path' && (second !== undefined ||
          ('pathVariables' in scope && scope.pathVariables !== undefined && first !== undefined && !scope.pathVariables.has(first))))) {
        yield diagnostic(badName === 'UNSAFE_PROPERTY' ? badName : 'INVALID_TEMPLATE', position);
      }
    }
  }

  if (context !== 'value' && Object.hasOwn(lookup, 'default')) {
    if (typeof lookup.default !== 'string' || !validChunk(lookup.default, context)) {
      yield diagnostic('INVALID_TEMPLATE', appendToken(at, 'default'));
    }
  }
  return undefined;
}

function validChunk(value: string, context: StringContext): boolean {
  switch (context) {
    case 'header': return HEADER_TEXT.test(value);
    case 'path': return scalarText(value) && pathPart(value);
    case 'query': return scalarText(value) && noControls(value);
    case 'text': return scalarText(value);
    case 'json': return true;
  }
}

// A valid component is encoded literally only for the RFC 3986 unreserved ASCII set.
function componentBytes(value: string): number {
  let bytes = 0;
  for (const char of value) bytes += /^[A-Za-z0-9._~-]$/.test(char) ? 1 : 3 * utf8Bytes(char);
  return bytes;
}

export function* stringParts(
  parts: StringTemplate,
  at: DiagnosticPath,
  scope: TemplateScope,
  context: StringContext,
): Issues<{ readonly literal: string | undefined; readonly knownBytes: number }> {
  let constant = true;
  let knownBytes = 0;
  const chunks: string[] = [];
  for (const [index, part] of parts.entries()) {
    const position = appendToken(at, String(index));
    if (typeof part === 'string') {
      if (context !== 'text' && !validChunk(part, context)) {
        yield diagnostic('INVALID_TEMPLATE', position);
      } else if (context === 'path' || context === 'query') {
        knownBytes += componentBytes(part);
      } else if (context === 'header') {
        knownBytes += part.length;
      }
      chunks.push(part);
    } else {
      constant = false;
      yield* lookupIssues(part, position, scope, context);
    }
  }
  const literal = constant ? chunks.join('') : undefined;
  if (context === 'text' && (literal === undefined ? chunks.some((chunk) => !scalarText(chunk)) : !scalarText(literal))) {
    yield diagnostic('INVALID_TEMPLATE', at);
  }
  return { literal, knownBytes };
}

export function* bodyTemplateBytes(
  node: TemplateNode,
  at: DiagnosticPath,
  scope: TemplateScope,
  mode: 'json' | 'text' | undefined,
): Issues<number | undefined> {
  const text = mode === 'text';
  switch (node.kind) {
    case 'lookup':
      yield* lookupIssues(node, at, scope, text ? 'text' : 'value');
      return undefined;
    case 'literal':
      if (!text) return compactBytes(node.value);
      if (typeof node.value === 'string' && scalarText(node.value)) return utf8Bytes(node.value);
      yield diagnostic('INVALID_TEMPLATE', appendToken(at, 'value'));
      return undefined;
    case 'string': {
      const result = yield* stringParts(node.parts, appendToken(at, 'parts'), scope, text ? 'text' : 'json');
      if (result.literal === undefined) return undefined;
      return text ? utf8Bytes(result.literal) : compactBytes(result.literal);
    }
    case 'array': {
      if (text) yield diagnostic('INVALID_TEMPLATE', at);
      let bytes = 2 + Math.max(0, node.items.length - 1);
      let constant = true;
      for (const [i, child] of node.items.entries()) {
        const size = yield* bodyTemplateBytes(child, appendToken(appendToken(at, 'items'), String(i)), scope, undefined);
        if (size === undefined) constant = false;
        else bytes += size;
      }
      return constant && !text ? bytes : undefined;
    }
    case 'object': {
      if (text) yield diagnostic('INVALID_TEMPLATE', at);
      const entries = Object.entries(node.fields);
      let bytes = 2 + Math.max(0, entries.length - 1);
      let constant = true;
      const fields = redact(appendToken(at, 'fields'));
      for (const [key, child] of entries) {
        const size = yield* bodyTemplateBytes(child, fields, scope, undefined);
        if (size === undefined) constant = false;
        else bytes += compactBytes(key) + 1 + size;
      }
      return constant && !text ? bytes : undefined;
    }
  }
}

export function* targetTemplateIssues(
  target: TargetTemplate,
  at: DiagnosticPath,
  scope: TemplateScope,
): Issues {
  const segments = appendToken(at, 'segments');
  let bytes = 1 + Math.max(0, target.segments.length - 1);
  if (target.trailingSlash === true) {
    if (target.segments.length === 0) yield diagnostic('INVALID_TEMPLATE', appendToken(at, 'trailingSlash'));
    else bytes += 1;
  }
  for (const [i, segment] of target.segments.entries()) {
    const position = appendToken(segments, String(i));
    const { literal, knownBytes } = yield* stringParts(segment, position, scope, 'path');
    bytes += knownBytes;
    if (literal !== undefined && pathPart(literal) && scalarText(literal) && !validSegment(literal)) {
      yield diagnostic('INVALID_TEMPLATE', position);
    }
    const [part] = segment;
    if (segment.length === 1 && typeof part !== 'string' && part.default !== undefined &&
      validChunk(part.default, 'path') && !validSegment(part.default)) {
      yield diagnostic('INVALID_TEMPLATE', appendToken(appendToken(position, '0'), 'default'));
    }
  }
  for (const [i, entry] of (target.query ?? []).entries()) {
    const position = appendToken(appendToken(at, 'query'), String(i));
    const invalid = queryName(entry.name);
    if (invalid !== undefined || !scalarText(entry.name)) {
      yield diagnostic(invalid === 'UNSAFE_PROPERTY' ? invalid : 'INVALID_TEMPLATE', appendToken(position, 'name'));
    } else {
      bytes += 1 + componentBytes(entry.name);
    }
    if (entry.value !== undefined) {
      const part = yield* stringParts(entry.value, appendToken(position, 'value'), scope, 'query');
      bytes += 1 + part.knownBytes;
    }
  }
  if (bytes > TARGET_BYTES) yield diagnostic('RESOURCE_LIMIT_EXCEEDED', at);
  return undefined;
}
