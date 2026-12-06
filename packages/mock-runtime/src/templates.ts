import { Buffer } from 'node:buffer';
import type { JsonObject, JsonValue, StringTemplate, TargetTemplate, TemplateNode, TemplateSource } from '@api-scenario-studio/model';
import type { ResponseDefinition, TemplateLookup } from '@api-scenario-studio/model';
import type { DeepReadonly, ReadonlyJsonValue, WorkspaceSnapshot } from '@api-scenario-studio/storage';
import type { RequestRenderCode, TemplateDiagnostic, TemplateLocation } from './contracts.js';
import { bodyMode, checkHeaderValue, MAX_BODY_BYTES, MAX_HEADER_BYTES, MAX_HEADER_COUNT, staticBody, staticHeaders } from './http-message.js';
import type { HttpBody } from './http-message.js';
import { JsonOutput, utf8Width } from './json-output.js';
import { lookup, pointerTokens } from './json-predicate.js';
import { RuntimeFailure } from './limits.js';
import type { WorkBudget } from './limits.js';
import { MAX_TARGET_LENGTH, parseRequestTarget } from './request-target.js';

export type Namespaces = Partial<Record<TemplateSource, ReadonlyJsonValue>>;
type TemplatedMessage = DeepReadonly<Pick<ResponseDefinition, 'body' | 'bodyTemplate' | 'headers' | 'headerTemplates'>>;
type Node = DeepReadonly<TemplateNode>;
type Lookup = DeepReadonly<TemplateLookup>;

function diagnostic(category: RequestRenderCode, location: TemplateLocation): TemplateDiagnostic {
  return Object.freeze({ category, location: Object.freeze(location) });
}

export class TemplateFailure extends Error {
  readonly templateDiagnostic?: TemplateDiagnostic;

  constructor(readonly code: Exclude<RequestRenderCode, 'RESOURCE_LIMIT' | 'WORK_LIMIT'>, location?: TemplateLocation) {
    super(code);
    if (location !== undefined) this.templateDiagnostic = diagnostic(code, location);
  }
}

function atTemplate<T>(location: TemplateLocation, operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof TemplateFailure && error.templateDiagnostic === undefined) {
      throw new TemplateFailure(error.code, location);
    }
    if (error instanceof RuntimeFailure && error.templateDiagnostic === undefined &&
        (error.code === 'RESOURCE_LIMIT' || error.code === 'WORK_LIMIT')) {
      throw new RuntimeFailure(error.code, diagnostic(error.code, location));
    }
    throw error;
  }
}

export function fixtureNamespace(fixtures: WorkspaceSnapshot['fixtures']): ReadonlyJsonValue {
  const values: Record<string, ReadonlyJsonValue> = {};
  for (const [key, value] of Object.entries(fixtures)) {
    if (value !== undefined) Object.defineProperty(values, key, { value, enumerable: true });
  }
  return Object.freeze(values);
}

export interface PreparedTemplates {
  readonly tokens: ReadonlyMap<string, readonly string[]>;
  readonly fields: TemplatedMessage;
  readonly target?: TargetTemplate;
  readonly dynamicFields: ReadonlySet<TemplateLocation['field']>;
}

export function prepareTemplates(
  fields: TemplatedMessage, target: TargetTemplate | undefined, work: WorkBudget,
): PreparedTemplates {
  const tokens = new Map<string, readonly string[]>();
  const dynamicFields = new Set<TemplateLocation['field']>();
  let field: TemplateLocation['field'] = 'bodyTemplate';
  const prepareLookup = ({ pointer }: Lookup) => {
    dynamicFields.add(field);
    work.bulk(pointer.length);
    if (!tokens.has(pointer)) {
      const prepared = pointerTokens(pointer);
      work.spend(prepared.length);
      tokens.set(pointer, prepared);
    }
  };
  const prepareString = (parts: StringTemplate) => {
    work.spend();
    for (const part of parts) {
      work.spend();
      if (typeof part === 'string') work.bulk(part.length);
      else prepareLookup(part);
    }
  };
  const prepareNode = (node: Node) => {
    work.spend();
    switch (node.kind) {
      case 'lookup': prepareLookup(node); break;
      case 'string': prepareString(node.parts); break;
      case 'array': node.items.forEach(prepareNode); break;
      case 'object':
        for (const [key, child] of Object.entries(node.fields)) {
          work.bulk(key.length);
          prepareNode(child);
        }
        break;
    }
  };
  if (fields.bodyTemplate !== undefined) prepareNode(fields.bodyTemplate);
  field = 'headerTemplates';
  for (const [name, value] of Object.entries(fields.headerTemplates ?? {})) {
    work.bulk(name.length);
    if (value.kind === 'single') prepareString(value.parts);
    else value.values.forEach(prepareString);
  }
  field = 'targetTemplate';
  for (const segment of target?.segments ?? []) prepareString(segment);
  for (const { name, value } of target?.query ?? []) {
    work.spend();
    work.bulk(name.length);
    if (value !== undefined) prepareString(value);
  }
  return { tokens, fields, dynamicFields, ...(target === undefined ? {} : { target }) };
}

export class TemplateEvaluator {
  constructor(
    readonly plan: PreparedTemplates, readonly sources: Namespaces, readonly work: WorkBudget,
  ) {}

  private resolve(node: Lookup): ReadonlyJsonValue {
    this.work.spend();
    const tokens = this.plan.tokens.get(node.pointer);
    if (tokens === undefined) throw new TemplateFailure('HTTP_ADMISSION');
    const value = lookup(this.sources[node.source], tokens, this.work);
    if (value !== undefined) return value;
    if (node.default !== undefined) return node.default;
    throw new TemplateFailure('LOOKUP_MISSING');
  }

  private interpolate(parts: StringTemplate, max: number, minimum = false, body = false): string {
    let length = 0;
    const chunks: string[] = [];
    for (const part of parts) {
      this.work.spend();
      const value = typeof part === 'string' ? part : minimum ? '' : this.resolve(part);
      if (typeof value !== 'string') throw new TemplateFailure('INTERPOLATION_TYPE');
      length += value.length;
      if (length > max) throw new RuntimeFailure('RESOURCE_LIMIT');
      this.work.bulk(value.length);
      chunks.push(value);
    }
    if (minimum && body && parts.some((part) => typeof part !== 'string')) {
      // At a lookup boundary, repairing a lone surrogate costs four UTF-8 bytes.
      // Opposite halves across a lookup can share those bytes when it renders empty.
      const runs: string[] = [];
      let start = 0;
      for (const [index, part] of parts.entries()) {
        if (typeof part === 'string') continue;
        const literal = chunks.slice(start, index).join('');
        if (literal !== '' || runs.length === 0) runs.push(literal);
        start = index + 1;
      }
      runs.push(chunks.slice(start).join(''));
      const high = /[\uD800-\uDBFF]$/;
      const low = /^[\uDC00-\uDFFF]/;
      return runs.map((literal, index) => {
        const previous = runs[index - 1];
        const leading = previous === undefined ? literal : literal.replace(low, high.test(previous) ? '' : 'aaaa');
        return index === runs.length - 1 ? leading : leading.replace(high, 'aaaa');
      }).join('');
    }
    return chunks.join('');
  }

  private evaluate(node: Node, output: JsonOutput, depth: number, minimum: boolean): JsonValue {
    this.work.spend();
    switch (node.kind) {
      case 'lookup': return output.scan(minimum ? 0 : this.resolve(node), depth, true);
      case 'literal': return output.scan(node.value, depth, true);
      case 'string':
        return output.scan(this.interpolate(node.parts, output.limit - output.bytes, minimum, true), depth, true);
      case 'array':
        output.visit(depth);
        output.add(2 + Math.max(0, node.items.length - 1));
        return node.items.map((item) => this.evaluate(item, output, depth + 1, minimum));
      case 'object': {
        output.visit(depth);
        output.add(2);
        const object: JsonObject = {};
        let first = true;
        for (const [key, child] of Object.entries(node.fields)) {
          output.add(first ? 1 : 2);
          output.string(key);
          first = false;
          Object.defineProperty(object, key, {
            value: this.evaluate(child, output, depth + 1, minimum), enumerable: true, writable: true, configurable: true,
          });
        }
        return object;
      }
    }
  }

  private textBody(template: Node, minimum = false): string {
    let value: ReadonlyJsonValue | undefined;
    switch (template.kind) {
      case 'string': value = this.interpolate(template.parts, MAX_BODY_BYTES, minimum, true); break;
      case 'lookup': value = minimum ? '' : this.resolve(template); break;
      case 'literal': value = template.value; break;
    }
    if (typeof value !== 'string' || value.length > MAX_BODY_BYTES) throw new TemplateFailure('HTTP_ADMISSION');
    this.work.bulk(value.length);
    if (/[\uD800-\uDFFF]/u.test(value)) throw new TemplateFailure('HTTP_ADMISSION');
    return value;
  }

  body(textMode: boolean): ReadonlyJsonValue | undefined {
    const { body, bodyTemplate } = this.plan.fields;
    if (bodyTemplate === undefined) return body;
    return textMode ? this.textBody(bodyTemplate)
      : this.evaluate(bodyTemplate, new JsonOutput(MAX_BODY_BYTES, this.work), 0, false);
  }

  httpBody(headers: Map<string, string[]>, preflight = false): HttpBody {
    const invalid = () => new TemplateFailure('HTTP_ADMISSION');
    const { body, bodyTemplate } = this.plan.fields;
    if (bodyTemplate === undefined) {
      return staticBody(body, headers, invalid);
    }
    return atTemplate({ field: 'bodyTemplate' }, () => {
      const mode = bodyMode(headers, invalid);
      if (preflight && this.plan.dynamicFields.has('bodyTemplate')) {
        if (mode === 'json') {
          const output = new JsonOutput(MAX_BODY_BYTES, this.work);
          this.evaluate(bodyTemplate, output, 0, true);
          return { text: undefined, length: output.bytes };
        }
        const size = Buffer.byteLength(this.textBody(bodyTemplate, true));
        if (size > MAX_BODY_BYTES) throw invalid();
        return { text: undefined, length: size };
      }
      return staticBody(this.body(mode === 'text'), headers, invalid);
    });
  }

  admissionFailure(): TemplateFailure {
    const field = this.plan.dynamicFields.values().next().value;
    return new TemplateFailure('HTTP_ADMISSION', field === undefined ? undefined : { field });
  }

  headers(
    kind: 'request' | 'response', minimum = false,
    invalid: (detail: string) => Error = () => new TemplateFailure('HTTP_ADMISSION'),
  ): Map<string, string[]> {
    const headers = staticHeaders(this.plan.fields.headers, kind, invalid);
    let bytes = 2;
    let count = 0;
    const add = (name: string, value: string) => {
      count += 1;
      bytes += name.length + 4 + value.length;
      this.work.spend();
      this.work.bulk(name.length + value.length);
      if (count > MAX_HEADER_COUNT || bytes > MAX_HEADER_BYTES) throw new RuntimeFailure('RESOURCE_LIMIT');
    };
    for (const [name, values] of headers) for (const value of values) add(name, value);
    let index = 0;
    for (const [name, template] of Object.entries(this.plan.fields.headerTemplates ?? {})) {
      const normalized = name.toLowerCase();
      if (headers.has(normalized) || normalized === 'content-type') throw invalid('has an invalid templated header name.');
      const parts = template.kind === 'single' ? [template.parts] : template.values;
      if (parts.length === 0) throw invalid('has invalid HTTP header multiplicity.');
      staticHeaders({ [name]: '' }, kind, invalid);
      const location = (offset: number): TemplateLocation => index + offset < MAX_HEADER_COUNT
        ? { field: 'headerTemplates', component: 'occurrence', index: index + offset } : { field: 'headerTemplates' };
      const values = parts.map((part, offset) => atTemplate(location(offset), () => {
        const value = this.interpolate(part, MAX_HEADER_BYTES - bytes - name.length - 4, minimum);
        add(name, value);
        return value;
      }));
      values.forEach((value, offset) => atTemplate(location(offset), () => {
        try {
          checkHeaderValue(normalized, value);
        } catch {
          throw invalid('has an invalid HTTP header.');
        }
      }));
      index += values.length;
      headers.set(normalized, values);
    }
    return headers;
  }

  target(minimum = false): string {
    const { target } = this.plan;
    if (target === undefined) throw new TemplateFailure('HTTP_ADMISSION');
    let length = 0;
    const chunks: string[] = [];
    const add = (value: string) => {
      length += value.length;
      if (length > MAX_TARGET_LENGTH) throw new RuntimeFailure('RESOURCE_LIMIT');
      chunks.push(value);
    };
    const encode = (value: string) => {
      if (value.length > MAX_TARGET_LENGTH - length) throw new RuntimeFailure('RESOURCE_LIMIT');
      this.work.bulk(value.length);
      let bytes = 0;
      for (const char of value) {
        const code = char.codePointAt(0) ?? 0;
        if (code < 32 || (code >= 127 && code <= 159) || (code >= 0xd800 && code <= 0xdfff)) {
          throw new TemplateFailure('HTTP_ADMISSION');
        }
        bytes += /^[A-Za-z0-9._~-]$/.test(char) ? 1 : utf8Width(code) * 3;
        if (bytes > MAX_TARGET_LENGTH - length) throw new RuntimeFailure('RESOURCE_LIMIT');
      }
      this.work.bulk(bytes);
      add(encodeURIComponent(value).replace(/[!'()*]/g, (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase()));
    };
    add('/');
    for (const [index, parts] of target.segments.entries()) {
      atTemplate({ field: 'targetTemplate', component: 'segment', index }, () => {
        if (index > 0) add('/');
        let value = this.interpolate(parts, MAX_TARGET_LENGTH - length, minimum);
        const canGrow = minimum && parts.some((part) => typeof part !== 'string');
        if (value === '' || value === '.' || value === '..') {
          if (!canGrow) throw new TemplateFailure('HTTP_ADMISSION');
          value += 'a';
        }
        if (/[/\\]/.test(value)) throw new TemplateFailure('HTTP_ADMISSION');
        encode(value);
      });
    }
    if (target.trailingSlash === true) atTemplate({ field: 'targetTemplate' }, () => add('/'));
    for (const [index, { name, value }] of (target.query ?? []).entries()) {
      atTemplate({ field: 'targetTemplate', component: 'query', index }, () => {
        add(index === 0 ? '?' : '&');
        encode(name);
        if (value !== undefined) {
          add('=');
          encode(this.interpolate(value, MAX_TARGET_LENGTH - length, minimum));
        }
      });
    }
    const rendered = chunks.join('');
    if (parseRequestTarget(rendered) === undefined) throw new TemplateFailure('HTTP_ADMISSION');
    return rendered;
  }
}
