import { isSupportedWorkspaceSchemaVersion, WORKSPACE_SCHEMA_VERSION } from '@api-scenario-studio/model';
import type { JsonArray, JsonObject, JsonPrimitive, JsonValue, WorkspaceSchemaVersion } from '@api-scenario-studio/model';

const primitive: JsonPrimitive = null;
const array: JsonArray = [primitive, { approved: true, totals: [3, 5] }];
const object: JsonObject = { id: 'synthetic-order', values: array };
const nested: JsonValue = [object, 'paid', false, 1, null];

const schemaVersion: WorkspaceSchemaVersion = WORKSPACE_SCHEMA_VERSION;
const version = (value: unknown): WorkspaceSchemaVersion | undefined => {
  if (isSupportedWorkspaceSchemaVersion(value)) {
    return value;
  }
  return undefined;
};

// @ts-expect-error JSON values exclude undefined.
const missingValue: JsonValue = undefined;
// @ts-expect-error JSON objects exclude undefined property values.
const missingProperty: JsonObject = { missing: undefined };
// @ts-expect-error JSON arrays exclude undefined elements.
const missingElement: JsonArray = [undefined];
// @ts-expect-error JSON values exclude functions.
const callback: JsonValue = () => 'synthetic-order';
// @ts-expect-error Dates require conversion to a JSON representation.
const date: JsonValue = new Date(0);
// @ts-expect-error JSON values exclude bigint.
const bigint: JsonValue = 1n;
// @ts-expect-error WorkspaceSchemaVersion only accepts the supported version.
const unsupportedVersion: WorkspaceSchemaVersion = 2;
