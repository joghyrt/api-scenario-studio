import type { JsonValue, ScenarioDefinition, ServiceDefinition, WorkspaceManifest } from '@api-scenario-studio/model';
import {
  validateJsonValue, validateScenarioDefinition, validateServiceDefinition, validateWorkspaceManifest,
} from '@api-scenario-studio/validation';
import type { ValidationFailure, ValidationResult } from '@api-scenario-studio/validation';
import { checkPlan, LoadBudget } from './budget.js';
import { checkWorkspaceLinks } from './cross-file.js';
import { checkAbort, Diagnostics, manifestSource, rootSource, StorageFailure } from './diagnostics.js';
import type { DocumentSource, ReferenceSource, StorageDiagnostic, StorageFailureResult } from './diagnostics.js';
import { readConfinedFile, verifyConfinedSource } from './fs/confined.js';
import type { LoadContext, ReadDocument, SourceEvidence } from './fs/confined.js';
import { requireAnchor, verifyRoot } from './fs/root.js';
import type { AuthorizedWorkspaceRoot, RootAnchor, WorkspaceLoadOptions } from './fs/root.js';
import { decodeSource } from './json/decode.js';
import { inspectJsonText, isUnsafeJsonKey } from './json/parser.js';
import { hashAcceptedWorkspace, WORKSPACE_MANIFEST_PATH } from './revision.js';
import { createSnapshot } from './snapshot.js';
import type { WorkspaceSnapshot } from './snapshot.js';

export type CandidateDocument<T> = {
  readonly path: string;
  readonly value: T;
};

export type IndexedDocument<T> = CandidateDocument<T> & { readonly source: ReferenceSource };
export interface IndexedWorkspaceDocuments extends WorkspaceDocumentCandidate {
  readonly services: readonly IndexedDocument<ServiceDefinition>[];
  readonly scenarios: readonly IndexedDocument<ScenarioDefinition>[];
  readonly fixtures: readonly IndexedDocument<JsonValue>[];
}

export interface WorkspaceDocumentCandidate {
  readonly manifest: WorkspaceManifest;
  readonly services: readonly CandidateDocument<ServiceDefinition>[];
  readonly scenarios: readonly CandidateDocument<ScenarioDefinition>[];
  readonly fixtures: readonly CandidateDocument<JsonValue>[];
}

export type CompatibilitySource = {
  readonly source: DocumentSource;
  copyOriginalBytes(): Uint8Array;
};

export type WorkspaceCompatibilityResult = {
  readonly status: 'compatibility';
  readonly sources: readonly CompatibilitySource[];
  readonly diagnostics: readonly StorageDiagnostic[];
  readonly truncated: boolean;
};

type SharedLoadResult = WorkspaceCompatibilityResult | StorageFailureResult;
export type WorkspaceCandidateResult =
  | { readonly status: 'candidate'; readonly candidate: WorkspaceDocumentCandidate }
  | SharedLoadResult;
export type WorkspaceLoadResult =
  | { readonly status: 'loaded'; readonly snapshot: WorkspaceSnapshot }
  | SharedLoadResult;

type NewerSource = {
  readonly source: DocumentSource;
  readonly bytes: Uint8Array;
  readonly failure: ValidationFailure;
};

type DocumentOutcome<T> = { readonly kind: 'valid'; readonly value: T }
  | { readonly kind: 'newer'; readonly newer: NewerSource }
  | { readonly kind: 'invalid' };

type DocumentReader = (
  root: RootAnchor, path: string, source: DocumentSource, context: LoadContext,
) => Promise<ReadDocument>;

interface CompleteLoadState {
  readonly evidence: SourceEvidence[];
  readonly fixtureSources: Map<string, Uint8Array>;
  readonly observe?: PersistenceContinuation<unknown>['observe'];
}

export interface LoadContinuationInput {
    readonly documents: IndexedWorkspaceDocuments;
    readonly revision: string;
    readonly fixtureSources: ReadonlyMap<string, Uint8Array>;
    readonly rawBytes: number;
}

interface PersistenceContinuation<T> {
  observe(this: void, read: ReadDocument, compact: number, values: number, text: string): void;
  prepare(input: LoadContinuationInput): T;
  afterVerification?(value: T, publish: () => WorkspaceSnapshot): T;
}

type ContinuedLoad<T> = { readonly status: 'continued'; readonly value: T } | SharedLoadResult;

export function recordValidation(failure: ValidationFailure, source: DocumentSource, diagnostics: Diagnostics): void {
  for (const diagnostic of failure.diagnostics) {
    diagnostics.add({ source, stage: 'validation', diagnostic, documentTruncated: failure.truncated });
  }
}

function compatibility(newer: readonly NewerSource[]): WorkspaceCompatibilityResult {
  const diagnostics = new Diagnostics();
  const sources = newer.map(({ source, bytes, failure }) => {
    recordValidation(failure, source, diagnostics);
    return Object.freeze({ source, copyOriginalBytes: () => bytes.slice() });
  });
  return { status: 'compatibility', sources, diagnostics: diagnostics.items, truncated: diagnostics.truncated };
}

async function loadDocument<T>(
  root: RootAnchor, path: string, source: DocumentSource, context: LoadContext,
  validate: (input: unknown) => ValidationResult<T>, diagnostics: Diagnostics, readDocument: DocumentReader,
  completeLoad: CompleteLoadState | undefined,
): Promise<DocumentOutcome<T>> {
  const { bytes, evidence: observed } = await readDocument(root, path, source, context);
  if (observed.path !== path || observed.source !== source) throw new Error('Unexpected confined source evidence.');
  completeLoad?.evidence.push(observed);
  checkAbort(context.signal, source);
  const text = decodeSource(bytes, source);
  const parsed = inspectJsonText(text);
  if (!parsed.ok) {
    diagnostics.add({ stage: 'parser', source, diagnostic: parsed.diagnostic });
    return { kind: 'invalid' };
  }

  const compact = context.budget.admitJson(parsed.value, parsed.values, source);
  // Complete versioned validators enforce generic safety before version classification.
  const result = validate(parsed.value);
  checkAbort(context.signal, source);
  if (result.ok) {
    completeLoad?.observe?.({ bytes, evidence: observed }, compact, parsed.values, text);
    // The confined reader transfers its newly allocated array. No public object references it.
    if (source.kind === 'fixture') completeLoad?.fixtureSources.set(path, bytes);
    return { kind: 'valid', value: result.value };
  }
  if (source.kind !== 'fixture' && result.diagnostics[0].code === 'SCHEMA_VERSION_UNSUPPORTED_NEWER') {
    return { kind: 'newer', newer: { source, bytes, failure: result } };
  }
  recordValidation(result, source, diagnostics);
  return { kind: 'invalid' };
}

export function checkManifestPlan(manifest: WorkspaceManifest): void {
  checkPlan(manifest);
  forbidManifestReference(manifest.services, 'service');
  forbidManifestReference(manifest.scenarios, 'scenario');
  forbidManifestReference(manifest.fixtures ?? [], 'fixture');
  const unsafeFixture = manifest.fixtures?.findIndex(isUnsafeJsonKey) ?? -1;
  if (unsafeFixture !== -1) {
    throw new StorageFailure('invalid', { code: 'UNSAFE_PROPERTY' }, { kind: 'fixture', index: unsafeFixture });
  }
}

function forbidManifestReference(paths: readonly string[], kind: ReferenceSource['kind']): void {
  const index = paths.findIndex((path) => path.toLowerCase() === WORKSPACE_MANIFEST_PATH);
  if (index >= 0) {
    throw new StorageFailure('invalid', { code: 'PATH_OUTSIDE_WORKSPACE' }, { kind, index });
  }
}

/** Produces ordered, individually validated documents for the later cross-file phase. */
export function loadWorkspaceCandidate(
  authorized: AuthorizedWorkspaceRoot, options: WorkspaceLoadOptions = {},
): Promise<WorkspaceCandidateResult> {
  return readCandidate(authorized, options, readConfinedFile);
}

/** Load, accept and publish an owned Workspace v1 snapshot or a read-only compatibility result. */
export function loadWorkspace(
  authorized: AuthorizedWorkspaceRoot, options: WorkspaceLoadOptions = {},
): Promise<WorkspaceLoadResult> {
  return readWorkspace(authorized, options, readConfinedFile);
}

/** Internal operation seams for scheduling and filesystem-change tests. */
export function readCandidate(
  authorized: AuthorizedWorkspaceRoot, options: WorkspaceLoadOptions, readDocument: DocumentReader,
): Promise<WorkspaceCandidateResult> {
  return load(authorized, options, readDocument, false);
}

export function readWorkspace(
  authorized: AuthorizedWorkspaceRoot, options: WorkspaceLoadOptions, readDocument: DocumentReader,
  recheck = verifyConfinedSource,
): Promise<WorkspaceLoadResult> {
  return load(authorized, options, readDocument, true, recheck);
}

/** Borrow same-read data during the complete load. Return the result only after final verification. */
export function continueAuthorizedLoad<T>(
  authorized: AuthorizedWorkspaceRoot, options: WorkspaceLoadOptions, continuation: PersistenceContinuation<T>,
): Promise<ContinuedLoad<T>> {
  return load(authorized, options, readConfinedFile, true, verifyPersistenceSource, continuation);
}

function verifyPersistenceSource(root: RootAnchor, evidence: SourceEvidence, context: LoadContext): Promise<void> {
  return verifyConfinedSource(root, evidence, context, true);
}

/** Fresh complete load with synchronous, private observation of the exact accepted read inputs. */
export function reloadWorkspaceForVerification(
  authorized: AuthorizedWorkspaceRoot, observe: (read: ReadDocument) => void,
): Promise<WorkspaceLoadResult> {
  return readWorkspace(authorized, {}, async (root, path, source, context) => {
    const read = await readConfinedFile(root, path, source, context);
    observe(read);
    return read;
  }, verifyPersistenceSource);
}

function load(
  authorized: AuthorizedWorkspaceRoot, options: WorkspaceLoadOptions, readDocument: DocumentReader, complete: false,
): Promise<WorkspaceCandidateResult>;
function load(
  authorized: AuthorizedWorkspaceRoot, options: WorkspaceLoadOptions, readDocument: DocumentReader, complete: true,
  recheck: typeof verifyConfinedSource,
): Promise<WorkspaceLoadResult>;
function load<T>(
  authorized: AuthorizedWorkspaceRoot, options: WorkspaceLoadOptions, readDocument: DocumentReader, complete: true,
  recheck: typeof verifyConfinedSource, continuation: PersistenceContinuation<T>,
): Promise<ContinuedLoad<T>>;
async function load<T>(
  authorized: AuthorizedWorkspaceRoot, options: WorkspaceLoadOptions, readDocument: DocumentReader, complete: boolean,
  recheck = verifyConfinedSource, continuation?: PersistenceContinuation<T>,
): Promise<WorkspaceCandidateResult | WorkspaceLoadResult | ContinuedLoad<T>> {
  const diagnostics = new Diagnostics();
  const { signal } = options;
  const completeLoad: CompleteLoadState | undefined = complete ? {
    evidence: [], fixtureSources: new Map(), ...(continuation && { observe: continuation.observe }),
  } : undefined;
  let active: DocumentSource | typeof rootSource = rootSource;

  function invalid(): StorageFailureResult {
    return { status: 'invalid', diagnostics: diagnostics.items, truncated: diagnostics.truncated };
  }

  try {
    checkAbort(signal, rootSource);
    const root = requireAnchor(authorized);
    const context: LoadContext = { budget: new LoadBudget(), identities: new Set(), signal };
    async function verify(sources: readonly SourceEvidence[]): Promise<void> {
      for (const observed of sources) {
        active = observed.source;
        await recheck(root, observed, context);
      }
      active = rootSource;
      await verifyRoot(root, signal);
    }

    active = manifestSource;
    const manifestResult = await loadDocument(
      root, WORKSPACE_MANIFEST_PATH, manifestSource, context, validateWorkspaceManifest, diagnostics, readDocument, completeLoad,
    );
    checkAbort(signal, active);
    if (manifestResult.kind === 'newer') {
      if (completeLoad !== undefined) await verify(completeLoad.evidence);
      checkAbort(signal, active);
      return compatibility([manifestResult.newer]);
    }
    if (manifestResult.kind === 'invalid') return invalid();
    const manifest = manifestResult.value;
    checkManifestPlan(manifest);

    const newer: NewerSource[] = [];
    async function collection<T>(
      paths: readonly string[], kind: ReferenceSource['kind'], validate: (input: unknown) => ValidationResult<T>,
    ): Promise<IndexedDocument<T>[]> {
      const documents: IndexedDocument<T>[] = [];
      for (const [index, path] of paths.entries()) {
        if (diagnostics.truncated) break;
        const source = Object.freeze({ kind, index });
        active = source;
        checkAbort(signal, source);
        let document: DocumentOutcome<T>;
        try {
          document = await loadDocument(root, path, source, context, validate, diagnostics, readDocument, completeLoad);
        } catch (error) {
          if (!(error instanceof StorageFailure) || error.status !== 'invalid') throw error;
          const issue = error.diagnostic;
          // Exhausted load budgets stop traversal. Input errors can be diagnosed per document.
          if (issue.stage === 'storage' && issue.code === 'RESOURCE_LIMIT_EXCEEDED') throw error;
          diagnostics.add(issue);
          continue;
        }
        if (document.kind === 'newer') newer.push(document.newer);
        if (document.kind === 'valid') documents.push({ path, value: document.value, source });
      }
      return documents;
    }

    const services = await collection(manifest.services, 'service', validateServiceDefinition);
    const scenarios = await collection(manifest.scenarios, 'scenario', validateScenarioDefinition);
    const fixtures = await collection(manifest.fixtures ?? [], 'fixture', validateJsonValue);
    checkAbort(signal, active);
    if (diagnostics.items.length !== 0) return invalid();
    if (completeLoad === undefined) {
      if (newer.length !== 0) return compatibility(newer);
      const candidate = {
        manifest,
        services: services.map(({ path, value }) => ({ path, value })),
        scenarios: scenarios.map(({ path, value }) => ({ path, value })),
        fixtures: fixtures.map(({ path, value }) => ({ path, value })),
      };
      return { status: 'candidate', candidate };
    }

    const indexes = checkWorkspaceLinks(
      { services, scenarios, fixtures }, newer.some(({ source }) => source.kind === 'service'),
      context.budget, diagnostics, signal,
    );
    if (diagnostics.items.length !== 0) return invalid();
    active = manifestSource;
    const documents = { manifest, services, scenarios, fixtures };
    const revision = newer.length === 0 ? hashAcceptedWorkspace(documents, completeLoad.fixtureSources, signal) : undefined;
    const continued = revision !== undefined && continuation !== undefined ? {
      status: 'continued' as const,
      value: continuation.prepare({
        documents, revision, fixtureSources: completeLoad.fixtureSources, rawBytes: context.budget.rawUsed,
      }),
    } : undefined;
    completeLoad.fixtureSources.clear();
    await verify(completeLoad.evidence);
    checkAbort(signal, active);
    if (revision === undefined) return compatibility(newer);
    const publish = () => createSnapshot(documents, revision, indexes,
      completeLoad.evidence.map(({ source, path }) => ({ ...source, path })));
    if (continued !== undefined) {
      const value = continuation?.afterVerification === undefined
        ? continued.value : continuation.afterVerification(continued.value, publish);
      return { status: 'continued', value };
    }
    const snapshot = publish();
    checkAbort(signal, active);
    return { status: 'loaded', snapshot };
  } catch (error) {
    return diagnostics.failure(error, active);
  } finally {
    completeLoad?.fixtureSources.clear();
  }
}
