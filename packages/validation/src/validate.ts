import type { ScenarioDefinition, ServiceDefinition, WorkspaceManifest } from '@api-scenario-studio/model';
import { retainDiagnostics } from './diagnostics.js';
import type { ValidationDiagnostic } from './diagnostics.js';
import { ValidationInternalError } from './internal-error.js';
import type { ValidationResult } from './result.js';
import { scenarioIssues, serviceIssues, workspaceIssues } from './semantic/definitions.js';
import { validateScenarioStructure, validateServiceStructure, validateWorkspaceStructure } from './structural.js';

function complete<T>(
  structural: ValidationResult<T>,
  check: (value: T) => Generator<ValidationDiagnostic, undefined>,
): ValidationResult<T> {
  if (!structural.ok) return structural;
  try {
    const issues = check(structural.value);
    const first = issues.next();
    if (first.done) return structural;
    return { ok: false, ...retainDiagnostics(first.value, issues, false) };
  } catch {
    throw new ValidationInternalError('semantics');
  }
}

export function validateWorkspaceManifest(input: unknown): ValidationResult<WorkspaceManifest> {
  return complete(validateWorkspaceStructure(input), workspaceIssues);
}

export function validateServiceDefinition(input: unknown): ValidationResult<ServiceDefinition> {
  return complete(validateServiceStructure(input), serviceIssues);
}

export function validateScenarioDefinition(input: unknown): ValidationResult<ScenarioDefinition> {
  return complete(validateScenarioStructure(input), scenarioIssues);
}
