import type { JsonObject, JsonValue, StringTemplate, TargetTemplate, TemplateNode, TemplateSource } from '@api-scenario-studio/model';
import type { ResponseDefinition, TemplateLookup } from '@api-scenario-studio/model';
import type { DeepReadonly, ReadonlyJsonValue, WorkspaceSnapshot } from '@api-scenario-studio/storage';
import { MAX_BODY_BYTES, MAX_HEADER_BYTES, MAX_HEADER_COUNT, staticHeaders } from './http-message.js';
import { JsonOutput, utf8Width } from './json-output.js';
import { lookup, pointerTokens } from './json-predicate.js';
import { RuntimeFailure } from './limits.js';
import type { WorkBudget } from './limits.js';
import { MAX_TARGET_LENGTH, parseRequestTarget } from './request-target.js';

export type Namespaces = Partial<Record<TemplateSource, ReadonlyJsonValue>>;
type TemplatedMessage = DeepReadonly<Pick<ResponseDefinition, 'body' | 'bodyTemplate' | 'headers' | 'headerTemplates'>>;
type Node = DeepReadonly<TemplateNode>;
type Lookup = DeepReadonly<TemplateLookup>;

export class TemplateFailure extends Error {
  constructor(readonly code: 'LOOKUP_MISSING' | 'INTERPOLATION_TYPE' | 'HTTP_ADMISSION') {
    super(code);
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
}

export function prepareTemplates(
  fields: TemplatedMessage, target: TargetTemplate | undefined, work: WorkBudget,
): PreparedTemplates {
  const tokens = new Map<string, readonly string[]>();
  const prepareLookup = ({ pointer }: Lookup) => {
    work.bulk(pointer.length);
    if (!tokens.has(pointer)) tokens.set(pointer, pointerTokens(pointer));
  };
  const prepareString = (parts: StringTemplate) => {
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
      case 'object': Object.values(node.fields).forEach(prepareNode); break;
    }
  };
  if (fields.bodyTemplate !== undefined) prepareNode(fields.bodyTemplate);
  for (const value of Object.values(fields.headerTemplates ?? {})) {
    if (value.kind === 'single') prepareString(value.parts);
    else value.values.forEach(prepareString);
  }
  for (const segment of target?.segments ?? []) prepareString(segment);
  for (const { name, value } of target?.query ?? []) {
    work.spend();
    work.bulk(name.length);
    if (value !== undefined) prepareString(value);
  }
  return { tokens, fields, ...(target === undefined ? {} : { target }) };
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

  private interpolate(parts: StringTemplate, max: number, minimum = false): string {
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
    return chunks.join('');
  }

  private evaluate(node: Node, output: JsonOutput, depth: number): JsonValue {
    this.work.spend();
    switch (node.kind) {
      case 'lookup': return output.scan(this.resolve(node), depth, true);
      case 'literal': return output.scan(node.value, depth, true);
      case 'string': return output.scan(this.interpolate(node.parts, output.limit - output.bytes), depth, true);
      case 'array':
        output.visit(depth);
        output.add(2 + Math.max(0, node.items.length - 1));
        return node.items.map((item) => this.evaluate(item, output, depth + 1));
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
            value: this.evaluate(child, output, depth + 1), enumerable: true, writable: true, configurable: true,
          });
        }
        return object;
      }
    }
  }

  body(textMode: boolean): ReadonlyJsonValue | undefined {
    const { body, bodyTemplate } = this.plan.fields;
    if (bodyTemplate === undefined) return body;
    if (textMode) {
      const value = bodyTemplate.kind === 'string' ? this.interpolate(bodyTemplate.parts, MAX_BODY_BYTES)
        : bodyTemplate.kind === 'lookup' ? this.resolve(bodyTemplate)
          : bodyTemplate.kind === 'literal' ? bodyTemplate.value : undefined;
      if (typeof value !== 'string' || value.length > MAX_BODY_BYTES) throw new TemplateFailure('HTTP_ADMISSION');
      this.work.bulk(value.length);
      if (/[\uD800-\uDFFF]/u.test(value)) throw new TemplateFailure('HTTP_ADMISSION');
      return value;
    }
    return this.evaluate(bodyTemplate, new JsonOutput(MAX_BODY_BYTES, this.work), 0);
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
    for (const [name, template] of Object.entries(this.plan.fields.headerTemplates ?? {})) {
      const normalized = name.toLowerCase();
      if (headers.has(normalized) || normalized === 'content-type') throw invalid('has an invalid templated header name.');
      const parts = template.kind === 'single' ? [template.parts] : template.values;
      const values = parts.map((part) => {
        const value = this.interpolate(part, MAX_HEADER_BYTES - bytes - name.length - 4, minimum);
        add(name, value);
        return value;
      });
      const checked = staticHeaders({ [name]: values }, kind, invalid);
      headers.set(normalized, checked.get(normalized) ?? []);
    }
    return headers;
  }

  target(): string {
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
      if (index > 0) add('/');
      const value = this.interpolate(parts, MAX_TARGET_LENGTH - length);
      if (value === '' || value === '.' || value === '..' || /[/\\]/.test(value)) {
        throw new TemplateFailure('HTTP_ADMISSION');
      }
      encode(value);
    }
    if (target.trailingSlash === true) add('/');
    for (const [index, { name, value }] of (target.query ?? []).entries()) {
      add(index === 0 ? '?' : '&');
      encode(name);
      if (value !== undefined) {
        add('=');
        encode(this.interpolate(value, MAX_TARGET_LENGTH - length));
      }
    }
    const rendered = chunks.join('');
    if (parseRequestTarget(rendered) === undefined) throw new TemplateFailure('HTTP_ADMISSION');
    return rendered;
  }
}
