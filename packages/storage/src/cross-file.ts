import type {
  HeaderTemplates, JsonValue, ScenarioDefinition, ServiceDefinition, StringTemplate, TemplateLookup, TemplateNode,
} from '@api-scenario-studio/model';
import type { LoadBudget } from './budget.js';
import { checkAbort } from './diagnostics.js';
import type { Diagnostics, ReferenceSource, SafeLocation } from './diagnostics.js';
import type { CandidateDocument, IndexedDocument } from './load.js';

export interface WorkspaceIndexes {
  readonly services: ReadonlyMap<string, ServiceDefinition>;
  readonly scenarios: ReadonlyMap<string, ScenarioDefinition>;
  readonly fixtures: Readonly<Record<string, JsonValue>>;
}

// Appended tokens are known structural names or array indices. Dynamic field names are redacted.
function at(parent: SafeLocation, token: string | number): SafeLocation {
  if (!parent.pathExact) return parent;
  const path = `${parent.path}/${token}`;
  return path.length <= 512 ? { path, pathExact: true } : { path: parent.path, pathExact: false };
}

const idLocation = { path: '/id', pathExact: true } as const;

function checkFixtureTemplates(
  services: readonly IndexedDocument<ServiceDefinition>[], scenarios: readonly IndexedDocument<ScenarioDefinition>[],
  fixtures: Readonly<Record<string, JsonValue>>, diagnostics: Diagnostics, signal: AbortSignal | undefined,
): void {
  function lookup(node: TemplateLookup, location: SafeLocation, source: ReferenceSource): void {
    checkAbort(signal, source);
    if (node.source !== 'fixture' || node.pointer === '' || Object.hasOwn(node, 'default')) return;
    // The full pointer has already passed Validation, including its escape and unsafe-token policy.
    const delimiter = node.pointer.indexOf('/', 1);
    const key = node.pointer.slice(1, delimiter === -1 ? undefined : delimiter).replaceAll('~1', '/').replaceAll('~0', '~');
    if (!Object.hasOwn(fixtures, key)) diagnostics.crossFile('MISSING_FIXTURE_LOOKUP', source, at(location, 'pointer'));
  }

  function parts(template: StringTemplate, location: SafeLocation, source: ReferenceSource): void {
    for (const [index, part] of template.entries()) {
      if (diagnostics.truncated) break;
      if (typeof part !== 'string') lookup(part, at(location, index), source);
    }
  }

  function body(node: TemplateNode, location: SafeLocation, source: ReferenceSource): void {
    if (diagnostics.truncated) return;
    switch (node.kind) {
      case 'literal': break;
      case 'lookup': lookup(node, location, source); break;
      case 'string': parts(node.parts, at(location, 'parts'), source); break;
      case 'array': {
        const items = at(location, 'items');
        for (const [index, child] of node.items.entries()) {
          if (diagnostics.truncated) break;
          body(child, at(items, index), source);
        }
        break;
      }
      case 'object': {
        const fields = { path: at(location, 'fields').path, pathExact: false };
        for (const child of Object.values(node.fields)) {
          if (diagnostics.truncated) break;
          body(child, fields, source);
        }
        break;
      }
    }
  }

  function message(
    fields: { readonly bodyTemplate?: TemplateNode; readonly headerTemplates?: HeaderTemplates },
    location: SafeLocation, source: ReferenceSource,
  ): void {
    if (fields.bodyTemplate !== undefined) body(fields.bodyTemplate, at(location, 'bodyTemplate'), source);
    if (fields.headerTemplates === undefined || diagnostics.truncated) return;
    const headers = { path: at(location, 'headerTemplates').path, pathExact: false };
    for (const header of Object.values(fields.headerTemplates)) {
      if (diagnostics.truncated) break;
      if (header.kind === 'single') parts(header.parts, headers, source);
      else for (const values of header.values) {
        if (diagnostics.truncated) break;
        parts(values, headers, source);
      }
    }
  }

  for (const { source, value } of services) {
    for (const [index, rule] of value.rules.entries()) {
      if (diagnostics.truncated) return;
      checkAbort(signal, source);
      const location = { path: `/rules/${index}`, pathExact: true };
      if (rule.response !== undefined) message(rule.response, at(location, 'response'), source);
      else for (const [responseIndex, response] of rule.sequence.responses.entries()) {
        if (diagnostics.truncated) return;
        message(response, at(at(at(location, 'sequence'), 'responses'), responseIndex), source);
      }
    }
  }
  for (const { source, value } of scenarios) {
    for (const [index, { request }] of value.steps.entries()) {
      if (diagnostics.truncated) return;
      checkAbort(signal, source);
      const location = { path: `/steps/${index}/request`, pathExact: true };
      message(request, location, source);
      const target = request.targetTemplate;
      if (target === undefined) continue;
      const targetLocation = at(location, 'targetTemplate');
      for (const [segmentIndex, segment] of target.segments.entries()) {
        if (diagnostics.truncated) return;
        parts(segment, at(at(targetLocation, 'segments'), segmentIndex), source);
      }
      for (const [queryIndex, query] of (target.query ?? []).entries()) {
        if (diagnostics.truncated) return;
        if (query.value !== undefined) parts(query.value, at(at(at(targetLocation, 'query'), queryIndex), 'value'), source);
      }
    }
  }
}

export function checkWorkspaceLinks(
  documents: {
    readonly services: readonly IndexedDocument<ServiceDefinition>[];
    readonly scenarios: readonly IndexedDocument<ScenarioDefinition>[];
    readonly fixtures: readonly CandidateDocument<JsonValue>[];
  },
  hasNewerService: boolean, budget: LoadBudget, diagnostics: Diagnostics, signal: AbortSignal | undefined,
): WorkspaceIndexes {
  const services = new Map<string, ServiceDefinition>();
  const scenarios = new Map<string, ScenarioDefinition>();
  const fixtures: Record<string, JsonValue> = {};
  Object.setPrototypeOf(fixtures, null);
  for (const { value, source } of documents.services) {
    if (diagnostics.truncated) break;
    checkAbort(signal, source);
    budget.admitRules(value.rules.length, source);
    if (services.has(value.id)) diagnostics.crossFile('DUPLICATE_SERVICE_ID', source, idLocation);
    else services.set(value.id, value);
  }
  for (const { value, source } of documents.scenarios) {
    if (diagnostics.truncated) break;
    checkAbort(signal, source);
    if (scenarios.has(value.id)) diagnostics.crossFile('DUPLICATE_SCENARIO_ID', source, idLocation);
    else scenarios.set(value.id, value);
  }
  for (const { value, source } of documents.scenarios) {
    for (const [index, { request }] of value.steps.entries()) {
      if (diagnostics.truncated) break;
      checkAbort(signal, source);
      if (!services.has(request.serviceId) && !hasNewerService) {
        diagnostics.crossFile('UNRESOLVED_SERVICE_REFERENCE', source,
          { path: `/steps/${index}/request/serviceId`, pathExact: true });
      }
    }
    if (diagnostics.truncated) break;
  }
  if (!diagnostics.truncated) {
    for (const { path, value } of documents.fixtures) fixtures[path] = value;
    checkFixtureTemplates(documents.services, documents.scenarios, fixtures, diagnostics, signal);
  }
  return { services, scenarios, fixtures };
}
