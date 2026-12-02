import type { JsonValue, ScenarioDefinition, ServiceDefinition, WorkspaceManifest } from '@api-scenario-studio/model';
import {
  ValidationInternalError, validateJsonValue, validateScenarioStructure, validateServiceStructure, validateWorkspaceStructure,
  validateScenarioDefinition, validateServiceDefinition, validateWorkspaceManifest,
} from '@api-scenario-studio/validation';
import type { ValidationDiagnostic, ValidationDiagnosticCode, ValidationFailure, ValidationResult } from '@api-scenario-studio/validation';

declare const input: unknown;
const json: ValidationResult<JsonValue> = validateJsonValue(input);
const manifest: ValidationResult<WorkspaceManifest> = validateWorkspaceStructure(input);
const service: ValidationResult<ServiceDefinition> = validateServiceStructure(input);
const scenario: ValidationResult<ScenarioDefinition> = validateScenarioStructure(input);
const fault = new ValidationInternalError('structure');

if (json.ok) {
  const owned: JsonValue = json.value;
  const emptyDiagnostics: readonly [] = json.diagnostics;
  const complete: false = json.truncated;
  if (Array.isArray(owned)) owned.push(null);
} else {
  const failed: ValidationFailure = json;
  const first: ValidationDiagnostic = failed.diagnostics[0];
  const code: ValidationDiagnosticCode = first.code;
  // @ts-expect-error Failure never contains a partially validated value.
  const rejectedValue = failed.value;
  // @ts-expect-error Dependency-specific schema paths are private.
  const schemaPath = first.schemaPath;
}

if (scenario.ok) {
  const version: 1 = scenario.value.schemaVersion;
  // @ts-expect-error Structural success does not claim semantic validation.
  const semanticallyValidated = scenario.semanticallyValidated;
}

// @ts-expect-error Ajv keyword names are not application diagnostic codes.
const rawCode: ValidationDiagnosticCode = 'additionalProperties';
// @ts-expect-error A failure must contain one or more diagnostics.
const emptyFailure: ValidationFailure = { ok: false, diagnostics: [], truncated: false };

const completeManifest: ValidationResult<WorkspaceManifest> = validateWorkspaceManifest(input);
const completeService: ValidationResult<ServiceDefinition> = validateServiceDefinition(input);
const completeScenario: ValidationResult<ScenarioDefinition> = validateScenarioDefinition(input);
const semanticFault = new ValidationInternalError('semantics');

if (completeManifest.ok) {
  const definition: WorkspaceManifest = completeManifest.value;
  const diagnostics: readonly [] = completeManifest.diagnostics;
} else {
  const diagnostics: ValidationFailure['diagnostics'] = completeManifest.diagnostics;
  // @ts-expect-error A failed complete validation exposes no partial document.
  const definition = completeManifest.value;
}

if (completeScenario.ok) {
  const targetPath: string | undefined = completeScenario.value.steps[0]?.request.path;
  // @ts-expect-error Complete validation does not narrow a request to its literal target variant.
  const literalPath: string = completeScenario.value.steps[0]?.request.path;
}
