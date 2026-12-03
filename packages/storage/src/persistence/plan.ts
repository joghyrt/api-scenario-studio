import { Buffer } from 'node:buffer';
import type { JsonValue, ScenarioDefinition, ServiceDefinition } from '@api-scenario-studio/model';
import {
  validateScenarioDefinition, validateServiceDefinition, validateWorkspaceManifest,
} from '@api-scenario-studio/validation';
import type { ValidationResult } from '@api-scenario-studio/validation';
import { LoadBudget } from '../budget.js';
import { emitCanonicalJson } from '../canonical/emitter.js';
import { checkWorkspaceLinks } from '../cross-file.js';
import { checkAbort, Diagnostics, manifestSource, rootSource, StorageFailure } from '../diagnostics.js';
import type { DocumentSource, ReferenceKind, StorageDiagnostic } from '../diagnostics.js';
import type { AuthorizedWorkspaceRoot, WorkspaceLoadOptions } from '../fs/root.js';
import { MAX_SOURCE_BYTES } from '../json/limits.js';
import { inspectJsonText } from '../json/parser.js';
import { checkManifestPlan, continueAuthorizedLoad, recordValidation } from '../load.js';
import type { IndexedDocument, IndexedWorkspaceDocuments } from '../load.js';
import { hashAcceptedWorkspace, WORKSPACE_MANIFEST_PATH } from '../revision.js';
import { admitsTarget, targetPath, writeAuthorization, WriteNotAuthorized } from './authorization.js';
import type {
  ClaimedWrite, DefinitionTarget, WorkspaceEditBase, WorkspaceWriteGrant, WriteAuthorization,
} from './authorization.js';
import { byteEvidence } from './source-evidence.js';
import type { ByteEvidence, PersistenceSource } from './source-evidence.js';

const planBrand: unique symbol = Symbol('SavePlan');
export type SavePlan = { readonly [planBrand]: true };

export interface WorkspaceSaveDraft {
  readonly target: DefinitionTarget;
  readonly jsonText: unknown;
  readonly editBase?: WorkspaceEditBase;
}

export interface PlanEvidence {
  readonly claim: ClaimedWrite;
  readonly signal: AbortSignal | undefined;
  readonly sources: readonly PersistenceSource[];
  readonly proposedUnchanged: readonly PersistenceSource[];
  readonly selected: PersistenceSource;
  readonly output: Uint8Array;
  readonly outputEvidence: ByteEvidence;
  readonly proposedRevision: string;
}

type PlanIssue = 'WRITE_NOT_AUTHORIZED' | 'UNSUPPORTED_VERSION' | 'TARGET_CHANGED' | 'EDIT_BASE_CONFLICT'
  | 'INVALID_DRAFT' | 'IDENTITY_CHANGED' | 'TOPOLOGY_CHANGED' | 'CANONICAL_LIMIT'
  | 'CURRENT_WORKSPACE_INVALID' | 'PROPOSED_WORKSPACE_INVALID' | 'INTERNAL_ERROR';

type PlanFailure = {
  readonly status: 'rejected' | 'aborted';
  readonly code: PlanIssue | 'ABORTED';
  readonly diagnostics: readonly StorageDiagnostic[];
  readonly truncated: boolean;
};

type DraftProposal = {
  readonly documents: IndexedWorkspaceDocuments;
};

type NoChange = { readonly status: 'unchanged'; readonly revision: string };
type PlanResult = PlanFailure | NoChange | { readonly status: 'planned'; readonly plan: SavePlan };

function rejected(code: PlanIssue, diagnostics = new Diagnostics()): PlanFailure {
  return { status: 'rejected', code, diagnostics: diagnostics.items, truncated: diagnostics.truncated };
}

const aborted: PlanFailure = Object.freeze({ status: 'aborted', code: 'ABORTED', diagnostics: Object.freeze([]), truncated: false });

function draftProperties(draft: unknown) {
  try {
    if (typeof draft !== 'object' || draft === null || Array.isArray(draft)) return undefined;
    const prototype: unknown = Object.getPrototypeOf(draft);
    if (prototype !== null && prototype !== Object.prototype) return undefined;
    return {
      target: Object.getOwnPropertyDescriptor(draft, 'target'),
      text: Object.getOwnPropertyDescriptor(draft, 'jsonText'),
      base: Object.getOwnPropertyDescriptor(draft, 'editBase'),
    };
  } catch {
    return undefined;
  }
}

function ownData(descriptor: PropertyDescriptor | undefined): descriptor is PropertyDescriptor {
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
}

function sameMembers(before: readonly string[], after: readonly string[]): boolean {
  const expected = new Set(before);
  return before.length === after.length && after.every((entry) => expected.delete(entry)) && expected.size === 0;
}

function reorder<T>(paths: readonly string[], collection: readonly IndexedDocument<T>[], kind: ReferenceKind): IndexedDocument<T>[] {
  const values = new Map(collection.map(({ path, value }) => [path, value]));
  return paths.map((path, index) => {
    const value = values.get(path);
    if (value === undefined) throw new Error('Proposed manifest membership diverged.');
    return { path, value, source: { kind, index } };
  });
}

function validDraft<T>(
  validate: (input: unknown) => ValidationResult<T>, value: unknown, source: DocumentSource,
): { readonly ok: true; readonly value: T } | PlanFailure {
  const result = validate(value);
  if (result.ok) return result;
  const diagnostics = new Diagnostics();
  recordValidation(result, source, diagnostics);
  return rejected(result.diagnostics[0].code === 'SCHEMA_VERSION_UNSUPPORTED_NEWER'
    ? 'UNSUPPORTED_VERSION' : 'INVALID_DRAFT', diagnostics);
}

function propose(
  current: IndexedWorkspaceDocuments, target: DefinitionTarget, value: JsonValue, source: DocumentSource,
): DraftProposal | PlanFailure {
  if (target.kind === 'manifest') {
    const admitted = validDraft(validateWorkspaceManifest, value, source);
    if ('status' in admitted) return admitted;
    const manifest = admitted.value;
    if (manifest.id !== target.id) return rejected('IDENTITY_CHANGED');
    if (!sameMembers(current.manifest.services, manifest.services)
      || !sameMembers(current.manifest.scenarios, manifest.scenarios)
      || (current.manifest.fixtures === undefined) !== (manifest.fixtures === undefined)
      || !sameMembers(current.manifest.fixtures ?? [], manifest.fixtures ?? [])) return rejected('TOPOLOGY_CHANGED');
    checkManifestPlan(manifest);
    return {
      documents: {
        manifest,
        services: reorder(manifest.services, current.services, 'service'),
        scenarios: reorder(manifest.scenarios, current.scenarios, 'scenario'),
        fixtures: reorder(manifest.fixtures ?? [], current.fixtures, 'fixture'),
      },
    };
  }
  if (target.kind === 'service') {
    const admitted = validDraft(validateServiceDefinition, value, source);
    if ('status' in admitted) return admitted;
    const old = current.services.find(({ path }) => path === target.path);
    const service = admitted.value;
    if (old === undefined || service.id !== old.value.id
      || !sameMembers(old.value.rules.map(({ id }) => id), service.rules.map(({ id }) => id))) return rejected('IDENTITY_CHANGED');
    const services: IndexedDocument<ServiceDefinition>[] = current.services.map((entry) =>
      entry === old ? { ...entry, value: service } : entry);
    return { documents: { ...current, services } };
  }
  const admitted = validDraft(validateScenarioDefinition, value, source);
  if ('status' in admitted) return admitted;
  const old = current.scenarios.find(({ path }) => path === target.path);
  const scenario = admitted.value;
  if (old === undefined || scenario.id !== old.value.id
    || !sameMembers(old.value.steps.map(({ id }) => id), scenario.steps.map(({ id }) => id))) return rejected('IDENTITY_CHANGED');
  const scenarios: IndexedDocument<ScenarioDefinition>[] = current.scenarios.map((entry) =>
    entry === old ? { ...entry, value: scenario } : entry);
  return { documents: { ...current, scenarios } };
}

class CanonicalLimit extends Error {}

function encodeCanonical(value: JsonValue, signal: AbortSignal | undefined, source: DocumentSource): Buffer {
  let length = 0;
  emitCanonicalJson(value, (chunk) => {
    checkAbort(signal, source);
    length += Buffer.byteLength(chunk, 'utf8');
    if (length > MAX_SOURCE_BYTES) throw new CanonicalLimit();
  });
  const bytes = Buffer.alloc(length);
  let offset = 0;
  emitCanonicalJson(value, (chunk) => {
    checkAbort(signal, source);
    offset += bytes.write(chunk, offset, 'utf8');
  });
  if (offset !== length) throw new Error('Canonical output length diverged.');
  return bytes;
}

const plans = new WeakMap<SavePlan, PlanEvidence>();

export function takePlan(plan: SavePlan): PlanEvidence | undefined {
  const evidence = plans.get(plan);
  plans.delete(plan);
  return evidence;
}

/** The production planner has a fixed authority. Tests may use a separately clocked authority. */
export function createPlanner(authority: WriteAuthorization) {
  return async function planWorkspaceSave(
    root: AuthorizedWorkspaceRoot, grant: WorkspaceWriteGrant, draft: WorkspaceSaveDraft, options: WorkspaceLoadOptions = {},
  ): Promise<PlanResult> {
    const { signal } = options;
    try {
      const confirmTarget = authority.claim(root, grant);
      const properties = draftProperties(draft);
      if (properties === undefined || !ownData(properties.target)) throw new WriteNotAuthorized();
      const claim = confirmTarget(properties.target.value);
      checkAbort(signal, rootSource);
      const { text, base } = properties;
      if (!ownData(text) || (base !== undefined && !ownData(base))) return rejected('INVALID_DRAFT');
      const jsonText: unknown = text.value;
      const editBase: unknown = base?.value;
      // In Unicode mode a valid surrogate pair is a single code point outside this range.
      if (typeof jsonText !== 'string' || jsonText.length > MAX_SOURCE_BYTES || /[\uD800-\uDFFF]/u.test(jsonText)
        || jsonText.charCodeAt(0) === 0xfeff || Buffer.byteLength(jsonText, 'utf8') > MAX_SOURCE_BYTES) {
        return rejected('INVALID_DRAFT');
      }

      const path = targetPath(claim.target);
      const sources: PersistenceSource[] = [];
      let selectedBytes: Uint8Array | undefined;
      let selected: PersistenceSource | undefined;
      const loaded = await continueAuthorizedLoad(root, options, {
        observe({ bytes, evidence }, compact, values) {
          const observed = { ...byteEvidence(bytes), observed: evidence, compact, values };
          sources.push(observed);
          if (evidence.source.kind === claim.target.kind && evidence.path === path) {
            selected = observed;
            selectedBytes = bytes;
          }
        },
        prepare({ documents, revision, fixtureSources, rawBytes }): PlanEvidence | PlanFailure | NoChange {
          const original = selectedBytes;
          selectedBytes = undefined;
          if (selected === undefined || original === undefined || !admitsTarget(documents, claim.target)) {
            return rejected('TARGET_CHANGED');
          }
          if (editBase !== undefined && !authority.matchesBase(editBase, root, claim.target, revision, selected)) {
            return rejected('EDIT_BASE_CONFLICT');
          }
          const source = selected.observed.source;
          const parsed = inspectJsonText(jsonText);
          const diagnostics = new Diagnostics();
          if (!parsed.ok) {
            diagnostics.add({ source, stage: 'parser', diagnostic: parsed.diagnostic });
            return rejected('INVALID_DRAFT', diagnostics);
          }
          const proposal = propose(documents, claim.target, parsed.value, source);
          if ('status' in proposal) return proposal;
          const proposed = new LoadBudget();
          let output: Buffer;
          try {
            for (const original of sources) {
              if (original === selected) proposed.admitJson(parsed.value, parsed.values, source);
              else proposed.admitMeasuredJson(original.compact, original.values, original.observed.source);
            }
            checkWorkspaceLinks(proposal.documents, false, proposed, diagnostics, signal);
            if (diagnostics.items.length !== 0) return rejected('PROPOSED_WORKSPACE_INVALID', diagnostics);
            output = encodeCanonical(parsed.value, signal, source);
            proposed.readBytes(rawBytes - selected.length + output.byteLength, manifestSource);
          } catch (error) {
            if (error instanceof CanonicalLimit) return rejected('CANONICAL_LIMIT');
            if (error instanceof StorageFailure && error.status === 'invalid') {
              diagnostics.add(error.diagnostic);
              return rejected('PROPOSED_WORKSPACE_INVALID', diagnostics);
            }
            throw error;
          }
          if (output.equals(original)) return { status: 'unchanged', revision };
          const proposedRevision = hashAcceptedWorkspace(proposal.documents, fixtureSources, signal);
          const byPath = new Map(sources.map((source) => [source.observed.path, source]));
          const proposedOrder = [
            { path: WORKSPACE_MANIFEST_PATH, source: manifestSource },
            ...proposal.documents.services, ...proposal.documents.scenarios, ...proposal.documents.fixtures,
          ];
          const proposedUnchanged = proposedOrder.flatMap(({ path, source }) => {
            const evidence = byPath.get(path);
            if (evidence === undefined) throw new Error('Proposed source evidence is missing.');
            return evidence === selected ? [] : [{ ...evidence, observed: { ...evidence.observed, source } }];
          });
          return {
            claim, signal, sources, proposedUnchanged, selected, output, outputEvidence: byteEvidence(output), proposedRevision,
          };
        },
      });
      selectedBytes = undefined;
      checkAbort(signal, rootSource);
      claim.check();
      if (loaded.status !== 'continued') {
        return {
          status: 'rejected',
          code: loaded.status === 'compatibility' ? 'UNSUPPORTED_VERSION' : 'CURRENT_WORKSPACE_INVALID',
          diagnostics: loaded.diagnostics, truncated: loaded.truncated,
        };
      }
      if ('status' in loaded.value) return loaded.value;
      const plan: SavePlan = Object.freeze({ [planBrand]: true });
      plans.set(plan, loaded.value);
      return { status: 'planned', plan };
    } catch (error) {
      if (signal?.aborted) return aborted;
      return rejected(error instanceof WriteNotAuthorized ? 'WRITE_NOT_AUTHORIZED' : 'INTERNAL_ERROR');
    }
  };
}

export const planWorkspaceSave = createPlanner(writeAuthorization);
