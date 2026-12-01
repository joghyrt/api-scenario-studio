import type { WorkspaceDefaults, WorkspaceManifest } from '@api-scenario-studio/model';

const minimal = {
  schemaVersion: 1,
  id: 'test-workspace',
  name: 'Synthetic workspace',
  services: [],
  scenarios: [],
} satisfies WorkspaceManifest;

const defaults: WorkspaceDefaults = { seed: 12 };
const extended: WorkspaceManifest = { ...minimal, defaults, extensions: { flags: ['demo'], owner: null } };

// @ts-expect-error The manifest uses the supported literal schema version.
const unsupported: WorkspaceManifest = { ...minimal, schemaVersion: 2 };
// @ts-expect-error The manifest requires an explicit scenarios list.
const missingScenarios: WorkspaceManifest = { schemaVersion: 1, id: 'demo', name: 'Demo', services: [] };
// @ts-expect-error Manifest reference lists contain strings.
const numericReference: WorkspaceManifest = { ...minimal, services: [7] };
// @ts-expect-error The extensions field requires a JSON object.
const extensionsArray: WorkspaceManifest = { ...minimal, extensions: ['demo'] };
// @ts-expect-error Optional defaults must be omitted or a valid object.
const undefinedDefaults: WorkspaceManifest = { ...minimal, defaults: undefined };
// @ts-expect-error A fresh manifest literal cannot declare a contracts field.
const unknownManifestField: WorkspaceManifest = { ...minimal, contracts: [] };
// @ts-expect-error Manifest references exposed to consumers are readonly.
extended.services.push('services/another.json');
