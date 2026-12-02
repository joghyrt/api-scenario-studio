import { appendToken, redact, ROOT_PATH } from './diagnostics.js';
import type { DiagnosticPath } from './diagnostics.js';

interface PathShape {
  readonly fields?: Readonly<Record<string, PathShape>>;
  readonly element?: PathShape;
}

export interface PathCursor {
  readonly location: DiagnosticPath;
  readonly shape: PathShape;
}

const data: PathShape = {};
const list = (element: PathShape = data): PathShape => ({ element });
const fields = (children: Readonly<Record<string, PathShape>>): PathShape => ({ fields: children });

const lookup = fields({ kind: data, source: data, pointer: data, default: data });
const templateItems: PathShape = { get element() { return template; } };
const template: PathShape = { fields: {
  ...lookup.fields, value: data, parts: list(lookup), items: templateItems, fields: data,
} };
const body = { headers: data, headerTemplates: data, body: data, bodyTemplate: template };
const response = fields({ status: data, ...body, delayMs: data });
const predicate = fields({ kind: data, name: data, pointer: data, op: data, value: data, equals: data });
const identity = { schemaVersion: data, id: data, name: data };
const workspace = fields({
  ...identity, services: list(), scenarios: list(), fixtures: list(),
  defaults: fields({ seed: data, logicalStart: data }), extensions: data,
});
const service = fields({
  ...identity, listen: fields({ port: data }), rules: list(fields({
    id: data, priority: data, match: fields({
      method: data, path: data, headers: list(predicate), query: list(predicate),
      body: list(predicate), state: list(predicate),
    }),
    response, sequence: fields({ policy: data, responses: list(response) }),
    effects: list(fields({ op: data, pointer: data, value: data })), enabled: data, extensions: data,
  })),
  initialState: data, extensions: data,
});
const target = fields({
  segments: list(list(lookup)), trailingSlash: data,
  query: list(fields({ name: data, value: list(lookup) })),
});
const scenario = fields({
  ...identity, steps: list(fields({
    id: data, request: fields({
      serviceId: data, method: data, path: data, targetTemplate: target, timeoutMs: data, ...body,
    }),
    assertions: list(predicate), captures: list(fields({ name: data, pointer: data })), extensions: data,
  })), continueOnFailure: data, extensions: data,
});

export const JSON_PATH: PathCursor = { shape: data, location: ROOT_PATH };
export const DOCUMENT_PATHS: Readonly<Record<'workspace' | 'service' | 'scenario', PathCursor>> = {
  workspace: { shape: workspace, location: ROOT_PATH },
  service: { shape: service, location: ROOT_PATH },
  scenario: { shape: scenario, location: ROOT_PATH },
};

export function childPath(parent: PathCursor, key: string, array: boolean): PathCursor {
  if (!parent.location.pathExact) return parent;
  if (array) {
    return { shape: parent.shape.element ?? data, location: appendToken(parent.location, key) };
  }

  const children = parent.shape.fields;
  if (children !== undefined && Object.hasOwn(children, key)) {
    const shape = children[key];
    if (shape !== undefined) return { shape, location: appendToken(parent.location, key) };
  }
  return { shape: data, location: redact(parent.location) };
}
