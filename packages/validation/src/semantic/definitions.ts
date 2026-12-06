import { isWorkspaceLogicalStart, isWorkspaceSeed } from '@api-scenario-studio/model';
import type { MatchDefinition, ScenarioDefinition, ServiceDefinition, WorkspaceManifest } from '@api-scenario-studio/model';
import { appendToken, diagnostic, ROOT_PATH } from '../diagnostics.js';
import type { DiagnosticPath, ValidationDiagnostic, ValidationDiagnosticCode } from '../diagnostics.js';
import { headerPredicateIssues, messageIssues } from './http-message.js';
import { matchPath, requestTarget } from './http-target.js';
import { BODY_BYTES, compactBytes, HTTP_TOKEN, identifier, pointer, portableReference, queryName, variableName } from './primitives.js';
import { targetTemplateIssues } from './templates.js';

type Issues = Generator<ValidationDiagnostic, undefined>;

function* issue(code: ValidationDiagnosticCode | undefined, at: DiagnosticPath): Issues {
  if (code !== undefined) yield diagnostic(code, at);
  return undefined;
}

function* identity(id: string, name: string): Issues {
  yield* issue(identifier(id), appendToken(ROOT_PATH, 'id'));
  if (name.trim() === '') yield diagnostic('INVALID_VALUE', appendToken(ROOT_PATH, 'name'));
  return undefined;
}

function* localId(value: string, at: DiagnosticPath, seen: Set<string>): Issues {
  const invalid = identifier(value);
  if (invalid !== undefined) yield diagnostic(invalid, at);
  else if (seen.has(value)) yield diagnostic('DUPLICATE_IDENTIFIER', at);
  else seen.add(value);
  return undefined;
}

export function* workspaceIssues(value: WorkspaceManifest): Issues {
  yield* identity(value.id, value.name);
  const seen = new Set<string>();
  for (const list of ['services', 'scenarios', 'fixtures'] as const) {
    for (const [i, reference] of (value[list] ?? []).entries()) {
      const at = appendToken(appendToken(ROOT_PATH, list), String(i));
      if (!portableReference(reference)) yield diagnostic('INVALID_RELATIVE_PATH', at);
      else {
        const folded = reference.toLowerCase();
        if (seen.has(folded)) yield diagnostic('DUPLICATE_REFERENCE', at);
        else seen.add(folded);
      }
    }
  }
  const { seed, logicalStart } = value.defaults ?? {};
  const defaults = appendToken(ROOT_PATH, 'defaults');
  if (seed !== undefined && !isWorkspaceSeed(seed)) {
    yield diagnostic('INVALID_VALUE', appendToken(defaults, 'seed'));
  }
  if (logicalStart !== undefined && !isWorkspaceLogicalStart(logicalStart)) {
    yield diagnostic('INVALID_TIMESTAMP', appendToken(defaults, 'logicalStart'));
  }
  return undefined;
}

function* matchIssues(match: MatchDefinition, at: DiagnosticPath, variables: Set<string>): Generator<ValidationDiagnostic, boolean> {
  if (!HTTP_TOKEN.test(match.method)) yield diagnostic('INVALID_HTTP_METHOD', appendToken(at, 'method'));
  const invalidPath = matchPath(match.path, variables);
  yield* issue(invalidPath, appendToken(at, 'path'));
  for (const [i, predicate] of (match.headers ?? []).entries()) {
    yield* headerPredicateIssues(predicate, appendToken(appendToken(at, 'headers'), String(i)));
  }
  for (const [i, predicate] of (match.query ?? []).entries()) {
    const invalid = queryName(predicate.name);
    const position = appendToken(appendToken(appendToken(at, 'query'), String(i)), 'name');
    if (invalid !== undefined) yield diagnostic(invalid === 'UNSAFE_PROPERTY' ? invalid : 'INVALID_VALUE', position);
  }
  for (const kind of ['body', 'state'] as const) {
    for (const [i, predicate] of (match[kind] ?? []).entries()) {
      const position = appendToken(appendToken(appendToken(at, kind), String(i)), 'pointer');
      yield* issue(pointer(predicate.pointer).issue, position);
    }
  }
  return invalidPath === undefined;
}

export function* serviceIssues(service: ServiceDefinition): Issues {
  yield* identity(service.id, service.name);
  const { port } = service.listen;
  if (port !== 0 && (port < 1024 || port > 65_535)) {
    yield diagnostic('INVALID_VALUE', appendToken(appendToken(ROOT_PATH, 'listen'), 'port'));
  }
  const seen = new Set<string>();
  for (const [i, rule] of service.rules.entries()) {
    const at = appendToken(appendToken(ROOT_PATH, 'rules'), String(i));
    yield* localId(rule.id, appendToken(at, 'id'), seen);
    if (!Number.isSafeInteger(rule.priority)) yield diagnostic('INVALID_VALUE', appendToken(at, 'priority'));
    const variables = new Set<string>();
    const validPath = yield* matchIssues(rule.match, appendToken(at, 'match'), variables);
    const scope = { pathVariables: validPath ? variables : undefined };
    if (rule.sequence === undefined) {
      yield* messageIssues(rule.response, appendToken(at, 'response'), scope);
    } else {
      const responses = appendToken(appendToken(at, 'sequence'), 'responses');
      for (const [j, response] of rule.sequence.responses.entries()) {
        yield* messageIssues(response, appendToken(responses, String(j)), scope);
      }
    }
    for (const [j, effect] of (rule.effects ?? []).entries()) {
      const position = appendToken(appendToken(appendToken(at, 'effects'), String(j)), 'pointer');
      const parsed = pointer(effect.pointer);
      if (parsed.issue !== undefined) yield diagnostic(parsed.issue, position);
      else if (parsed.tokens.length === 0) {
        if (effect.op !== 'set') yield diagnostic('INVALID_JSON_POINTER', position);
        else if (effect.value === null || typeof effect.value !== 'object' || Array.isArray(effect.value)) {
          yield diagnostic('INVALID_VALUE', appendToken(appendToken(appendToken(at, 'effects'), String(j)), 'value'));
        }
      }
    }
  }
  if (service.initialState !== undefined && compactBytes(service.initialState) > BODY_BYTES) {
    yield diagnostic('RESOURCE_LIMIT_EXCEEDED', appendToken(ROOT_PATH, 'initialState'));
  }
  return undefined;
}

export function* scenarioIssues(scenario: ScenarioDefinition): Issues {
  yield* identity(scenario.id, scenario.name);
  const stepIds = new Set<string>();
  const captured = new Set<string>();
  const scope = { captures: captured };
  for (const [i, step] of scenario.steps.entries()) {
    const at = appendToken(appendToken(ROOT_PATH, 'steps'), String(i));
    yield* localId(step.id, appendToken(at, 'id'), stepIds);
    const request = appendToken(at, 'request');
    const { serviceId, method, path, targetTemplate } = step.request;
    yield* issue(identifier(serviceId), appendToken(request, 'serviceId'));
    if (!HTTP_TOKEN.test(method) || method.toUpperCase() === 'ANY') {
      yield diagnostic('INVALID_HTTP_METHOD', appendToken(request, 'method'));
    }
    if (targetTemplate === undefined) {
      yield* issue(requestTarget(path), appendToken(request, 'path'));
    } else {
      yield* targetTemplateIssues(targetTemplate, appendToken(request, 'targetTemplate'), scope);
    }
    yield* messageIssues(step.request, request, scope);
    for (const [j, assertion] of step.assertions.entries()) {
      const position = appendToken(appendToken(at, 'assertions'), String(j));
      if (assertion.kind === 'header') yield* headerPredicateIssues(assertion, position);
      else if (assertion.kind === 'json') yield* issue(pointer(assertion.pointer).issue, appendToken(position, 'pointer'));
    }
    for (const [j, capture] of (step.captures ?? []).entries()) {
      const position = appendToken(appendToken(at, 'captures'), String(j));
      const nameAt = appendToken(position, 'name');
      const invalid = variableName(capture.name);
      if (invalid !== undefined) yield diagnostic(invalid, nameAt);
      else if (captured.has(capture.name)) yield diagnostic('DUPLICATE_IDENTIFIER', nameAt);
      else captured.add(capture.name);
      yield* issue(pointer(capture.pointer).issue, appendToken(position, 'pointer'));
    }
  }
  return undefined;
}
