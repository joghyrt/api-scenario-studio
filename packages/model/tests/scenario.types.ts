import type {
  CaptureDefinition,
  HeaderAssertion,
  JsonAssertion,
  ScenarioAssertion,
  ScenarioDefinition,
  ScenarioRequest,
  ScenarioStep,
  StatusAssertion,
} from '@api-scenario-studio/model';

const request: ScenarioRequest = {
  serviceId: 'payments',
  method: 'POST',
  path: '/payments?mode=demo',
  timeoutMs: 2000,
  headers: { 'Content-Type': 'application/json', 'X-Demo': ['first', 'second'] },
  body: { orderId: 'synthetic-order' },
};
const status: StatusAssertion = { kind: 'status', equals: 200 };
const json: JsonAssertion = { kind: 'json', pointer: '/paymentId', op: 'exists' };
const header: HeaderAssertion = { kind: 'header', name: 'Content-Type', op: 'contains', value: 'application/json' };
const capture: CaptureDefinition = { name: 'paymentId', pointer: '/paymentId' };
const step: ScenarioStep = {
  id: 'pay',
  request,
  assertions: [status, json, header],
  captures: [capture],
  extensions: { description: 'Synthetic payment' },
};
const scenario: ScenarioDefinition = {
  schemaVersion: 1,
  id: 'synthetic-scenario',
  name: 'Synthetic scenario',
  steps: [step],
  continueOnFailure: true,
  extensions: { labels: ['demo'] },
};

// @ts-expect-error The runner needs a service identifier for each request.
const missingService: ScenarioRequest = { method: 'GET', path: '/payments', timeoutMs: 2000 };
// @ts-expect-error Every scenario request requires a timeout.
const missingTimeout: ScenarioRequest = { serviceId: 'payments', method: 'GET', path: '/payments' };
// @ts-expect-error Request count has no public assertion contract yet.
const unsupportedAssertion: ScenarioAssertion = { kind: 'count', equals: 1 };
// @ts-expect-error JSON equality requires an expected value.
const missingJsonValue: ScenarioAssertion = { kind: 'json', pointer: '/paymentId', op: 'eq' };
// @ts-expect-error JSON existence excludes the value field.
const unexpectedJsonValue: ScenarioAssertion = { kind: 'json', pointer: '/paymentId', op: 'exists', value: null };
// @ts-expect-error JSON assertions support only equality and existence.
const unsupportedJsonOperator: JsonAssertion = { kind: 'json', pointer: '/paymentId', op: 'contains', value: 'demo' };
// @ts-expect-error A capture requires both a variable name and a response JSON Pointer.
const incompleteCapture: CaptureDefinition = { name: 'paymentId' };
// @ts-expect-error Request extensions are outside the permitted extension levels.
const requestExtension: ScenarioRequest = { ...request, extensions: {} };
