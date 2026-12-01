/**
 * Types for JSON data. Runtime validation must check untrusted values,
 * including finite numbers, absence of cycles and safe object keys.
 */
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export type JsonObject = { [key: string]: JsonValue };
export type JsonArray = JsonValue[];
