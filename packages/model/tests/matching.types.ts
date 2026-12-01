import type { MatchDefinition, NamedPredicate, PointerPredicate, ValuePredicate } from '@api-scenario-studio/model';

const contentType: NamedPredicate = { name: 'Content-Type', op: 'contains', value: 'application/json' };
const queryMembership: ValuePredicate<string> = { op: 'oneOf', value: ['preview', 'complete'] };
const nullBody: PointerPredicate = { pointer: '/order/metadata', op: 'eq', value: null };
const stateExists: PointerPredicate = { pointer: '/phase', op: 'exists' };
const match: MatchDefinition = {
  method: 'ANY',
  path: '/products/{id}',
  headers: [contentType],
  query: [{ name: 'mode', ...queryMembership }],
  body: [nullBody, { pointer: '/order/quantity', op: 'oneOf', value: [1, null] }],
  state: [stateExists],
};

// @ts-expect-error Matching operators are restricted to the supported union.
const unsupportedOperator: NamedPredicate = { name: 'Accept', op: 'regex', value: 'json' };
// @ts-expect-error Equality requires a value even when testing for JSON null.
const missingEqualityValue: PointerPredicate = { pointer: '/phase', op: 'eq' };
// @ts-expect-error Existence checks exclude the value field.
const existsWithValue: PointerPredicate = { pointer: '/phase', op: 'exists', value: null };
// @ts-expect-error Contains requires a string, including on JSON sources.
const numericSubstring: PointerPredicate = { pointer: '/phase', op: 'contains', value: 12 };
// @ts-expect-error Membership takes an array of expected values.
const scalarMembership: PointerPredicate = { pointer: '/phase', op: 'oneOf', value: 'ready' };
// @ts-expect-error Header equality requires a string value.
const numericHeader: NamedPredicate = { name: 'X-Count', op: 'eq', value: 12 };
// @ts-expect-error A body predicate selects a JSON Pointer.
const bodyWithName: MatchDefinition = { method: 'POST', path: '/products', body: [contentType] };
