import type { JsonPrimitive } from '@api-scenario-studio/model';

/** Recursive JSON contract used for fixture roots and nested payloads. */
export type ReadonlyJsonValue = JsonPrimitive | readonly ReadonlyJsonValue[] | { readonly [key: string]: ReadonlyJsonValue };
