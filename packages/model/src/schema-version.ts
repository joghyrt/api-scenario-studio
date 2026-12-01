export const WORKSPACE_SCHEMA_VERSION = 1 as const;

export type WorkspaceSchemaVersion = typeof WORKSPACE_SCHEMA_VERSION;

export function isSupportedWorkspaceSchemaVersion(
  value: unknown,
): value is WorkspaceSchemaVersion {
  return value === WORKSPACE_SCHEMA_VERSION;
}
