import type {
  HeaderMap,
  HeaderValue,
  ListenerConfiguration,
  ResponseDefinition,
  ResponseSequence,
  RuleDefinition,
  SequencePolicy,
  ServiceDefinition,
  StateEffect,
} from '@api-scenario-studio/model';

const listener: ListenerConfiguration = { port: 0 };
const repeatable: HeaderValue = ['demo-a', 'demo-b'] as const;
const headers: HeaderMap = { 'Content-Type': 'application/json', 'X-Demo': repeatable };
const responses: readonly ResponseDefinition[] = [
  { status: 204 },
  { status: 202, headers, body: null, delayMs: 10 },
  { status: 200, headers: { 'Content-Type': 'text/plain' }, body: 'ready' },
  { status: 200, body: [true, 2, { stage: 'complete' }] },
];
const policies: readonly SequencePolicy[] = ['repeatLast', 'cycle', 'exhaust'];
const sequences: readonly ResponseSequence[] = policies.map((policy) => ({ policy, responses }));
const effects: readonly StateEffect[] = [
  { op: 'set', pointer: '/stage', value: null },
  { op: 'remove', pointer: '/previous' },
  { op: 'increment', pointer: '/attempts', value: 1 },
];

const ruleFields = { id: 'synthetic-rule', priority: 1, match: { method: 'GET', path: '/status' } };
const fixed: RuleDefinition = { ...ruleFields, response: { status: 204 } };
const sequenced: RuleDefinition = {
  ...ruleFields,
  id: 'synthetic-sequence',
  sequence: { policy: 'cycle', responses },
  effects,
  enabled: false,
  extensions: { notes: 'demo sequence' },
};
const service: ServiceDefinition = {
  schemaVersion: 1,
  id: 'demo',
  name: 'Demo',
  listen: listener,
  rules: [fixed, sequenced],
  initialState: { attempts: 0 },
  extensions: { generated: false },
};
const selectResponseMode = (rule: RuleDefinition): ResponseDefinition | ResponseSequence =>
  rule.response === undefined ? rule.sequence : rule.response;

// @ts-expect-error Every service declares listener configuration.
const noListener: ServiceDefinition = { schemaVersion: 1, id: 'demo', name: 'Demo', rules: [] };
// @ts-expect-error The listener port is numeric.
const stringPort: ListenerConfiguration = { port: '8080' };
// @ts-expect-error Every rule has an explicit priority.
const noPriority: RuleDefinition = { id: 'demo', match: ruleFields.match, response: { status: 200 } };
// @ts-expect-error A rule must declare one response mode.
const noResponseMode: RuleDefinition = ruleFields;
const bothModes = { ...ruleFields, response: { status: 200 }, sequence: { policy: 'cycle', responses } } as const;
// @ts-expect-error Response modes are exclusive even when assigned from a variable.
const bothResponseModes: RuleDefinition = bothModes;
// @ts-expect-error The unselected response mode must be absent.
const undefinedSequence: RuleDefinition = { ...ruleFields, response: { status: 200 }, sequence: undefined };
// @ts-expect-error A response cannot contain a callback as its body.
const invalidBody: ResponseDefinition = { status: 200, body: () => 'ready' };
// @ts-expect-error Delay is a response field and never a sequence policy.
const unsupportedPolicy: ResponseSequence = { policy: 'delay', responses };
// @ts-expect-error State effect operators are restricted to set, remove and increment.
const unsupportedEffect: StateEffect = { op: 'append', pointer: '/items', value: 1 };
// @ts-expect-error A set effect requires an explicit JSON value.
const missingSetValue: StateEffect = { op: 'set', pointer: '/stage' };
// @ts-expect-error A remove effect excludes the value field.
const removeWithValue: StateEffect = { op: 'remove', pointer: '/stage', value: null };
// @ts-expect-error Increment operands must be numeric.
const stringIncrement: StateEffect = { op: 'increment', pointer: '/attempts', value: '1' };
// @ts-expect-error Listener configuration does not expose a host field.
const arbitraryHost: ListenerConfiguration = { port: 0, host: '0.0.0.0' };
