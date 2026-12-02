import type { HeaderTemplates, ResponseDefinition, ScenarioRequest, StringTemplate, TemplateNode } from '@api-scenario-studio/model';

const lookup = { kind: 'lookup', source: 'run', pointer: '/paymentId', default: null } satisfies TemplateNode;
const parts = ['payment-', { kind: 'lookup', source: 'run', pointer: '/paymentId', default: 'unknown' }] satisfies StringTemplate;
const headerTemplates = { 'x-example': { kind: 'repeat', values: [parts, ['second']] } } satisfies HeaderTemplates;
const legacyResponse = { status: 200, body: { kind: 'lookup', source: 'other' } } satisfies ResponseDefinition;
const templatedResponse = { status: 200, headers: { accept: 'application/json' }, headerTemplates, bodyTemplate: lookup } satisfies ResponseDefinition;
const literalRequest = { serviceId: 'payments', method: 'GET', timeoutMs: 2000, path: '/', body: null } satisfies ScenarioRequest;
const templatedRequest = { serviceId: 'payments', method: 'GET', timeoutMs: 2000, targetTemplate: { segments: [parts] }, bodyTemplate: lookup } satisfies ScenarioRequest;

// @ts-expect-error A response cannot combine literal JSON and an AST body.
const twoResponseBodies: ResponseDefinition = { status: 200, body: null, bodyTemplate: lookup };
// @ts-expect-error A request cannot combine literal JSON and an AST body.
const twoRequestBodies: ScenarioRequest = { ...literalRequest, bodyTemplate: lookup };
// @ts-expect-error A request must declare exactly one target.
const twoTargets: ScenarioRequest = { ...literalRequest, targetTemplate: { segments: [] } };
// @ts-expect-error A request must provide a literal or templated target.
const missingTarget: ScenarioRequest = { serviceId: 'payments', method: 'GET', timeoutMs: 2000 };
// @ts-expect-error Interpolated lookup defaults must be strings.
const invalidStringLookup: StringTemplate = [{ kind: 'lookup', source: 'run', pointer: '/id', default: null }];
// @ts-expect-error A string template contains at least one part.
const emptyParts: StringTemplate = [];
// @ts-expect-error The lookup source must be a declared namespace.
const invalidSource: TemplateNode = { kind: 'lookup', source: 'env', pointer: '/id' };
// @ts-expect-error A repeated header template contains at least one entry.
const emptyRepeat: HeaderTemplates = { 'x-example': { kind: 'repeat', values: [] } };
// @ts-expect-error A target template defines path/query components only.
const templateAuthority: ScenarioRequest = { ...templatedRequest, targetTemplate: { segments: [], host: 'example.test' } };
