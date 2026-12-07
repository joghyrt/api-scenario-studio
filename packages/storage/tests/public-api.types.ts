import type { JsonValue } from '@api-scenario-studio/model';
import { JsonParserInternalError, parseJsonText } from '@api-scenario-studio/storage';
import type { JsonParseDiagnostic, JsonParseDiagnosticCode, JsonParseResult } from '@api-scenario-studio/storage';
import { authorizeWorkspaceRoot, loadWorkspace, loadWorkspaceCandidate } from '@api-scenario-studio/storage';
import * as storage from '@api-scenario-studio/storage';
import type { WorkspaceDefinitionTarget, WorkspaceSaveResult } from '@api-scenario-studio/storage';
import type {
  AuthorizedWorkspaceRoot, ReadonlyJsonValue, WorkspaceCandidateResult, WorkspaceDocumentCandidate,
  WorkspaceLoadResult, WorkspaceSnapshot, WorkspaceSource,
} from '@api-scenario-studio/storage';

const result: JsonParseResult = parseJsonText('{"id":1}');
if (result.ok) {
  const value: JsonValue = result.value;
  // @ts-expect-error A successful parse has no diagnostic.
  const issue = result.diagnostic;
} else {
  const diagnostic: JsonParseDiagnostic = result.diagnostic;
  const code: JsonParseDiagnosticCode = diagnostic.code;
  if (diagnostic.code === 'RESOURCE_LIMIT_EXCEEDED') {
    const limit: 'depth' | 'values-and-edges' | 'string-length' = diagnostic.limit;
  }
  // @ts-expect-error A rejected parse has no value.
  const value = result.value;
}

const internal: Error = new JsonParserInternalError();

async function editCatalog(root: AuthorizedWorkspaceRoot, signal: AbortSignal): Promise<void> {
  // @ts-expect-error Editing requires an authorized root capability.
  storage.openWorkspaceEditing('checkout');
  // @ts-expect-error Manifest selection has an implicit path.
  const incorrect: WorkspaceDefinitionTarget = { kind: 'manifest', id: 'checkout-demo', path: 'studio.json' };
  const workspace = storage.openWorkspaceEditing(root);
  if (workspace.status !== 'opened') return;
  const opened = await workspace.openDefinition({ kind: 'service', id: 'catalog', path: 'services/catalog.json' });
  if (opened.status === 'opened') {
    opened.editor.setDraft(opened.text);
    // @ts-expect-error A save requires explicit approval.
    await opened.editor.save();
    const saved: WorkspaceSaveResult = await opened.editor.save((selection) => selection.text.length > 0, { signal });
    if (saved.status === 'saved') {
      const revision: string = saved.revision;
      // @ts-expect-error A verified save cannot report a changed root.
      const changed = saved.rootChanged;
    }
    if (saved.status === 'uncertain' && saved.rootChanged) {
      const mustReauthorize: true = saved.rootChanged;
    }
    if (saved.status === 'conflict') {
      // @ts-expect-error A conflict cannot publish a replacement revision.
      const revision = saved.revision;
    }
  }
  await workspace.close();
}

// @ts-expect-error Byte arrays require a separate decoding boundary.
parseJsonText(new Uint8Array());

// @ts-expect-error Resource diagnostics require a limit identifier.
const missingLimit: JsonParseDiagnostic = {
  code: 'RESOURCE_LIMIT_EXCEEDED', severity: 'error', message: '', offset: 0, line: 1, column: 1,
};

async function loadCandidate(selection: string, signal: AbortSignal): Promise<void> {
  const authorized = await authorizeWorkspaceRoot(selection, (canonical) => canonical.length > 0, { signal });
  if (authorized.status !== 'authorized') return;
  const result: WorkspaceCandidateResult = await loadWorkspaceCandidate(authorized.root, { signal });
  if (result.status === 'candidate') {
    const file: string | undefined = result.candidate.fixtures[0]?.path;
    // @ts-expect-error Candidate data carries no accepted revision.
    const revision = result.candidate.revision;
    // @ts-expect-error Candidates never expose privately retained file bytes.
    const raw = result.candidate.fixtures[0]?.bytes;
    // @ts-expect-error Candidate results are never runnable snapshots.
    const snapshot = result.snapshot;
  }
  if (result.status === 'compatibility') {
    const copy: Uint8Array | undefined = result.sources[0]?.copyOriginalBytes();
    // @ts-expect-error Compatibility never carries a partial supported candidate.
    const documents = result.candidate;
  }
  // @ts-expect-error Authorization tokens cannot be forged structurally.
  await loadWorkspaceCandidate({}, { signal });
  // @ts-expect-error A raw selected path is not a canonical authorization token.
  await loadWorkspaceCandidate(selection);
  // @ts-expect-error The abort signal must conform to the Node.js AbortSignal API.
  await loadWorkspaceCandidate(authorized.root, { signal: true });
}

async function loadAccepted(root: AuthorizedWorkspaceRoot, candidate: WorkspaceDocumentCandidate, signal: AbortSignal): Promise<void> {
  const result: WorkspaceLoadResult = await loadWorkspace(root, { signal });
  if (result.status === 'loaded') {
    const snapshot: WorkspaceSnapshot = result.snapshot;
    const revision: string = snapshot.revision;
    const snapshotShape: WorkspaceSnapshot = { ...snapshot, revision };
    // @ts-expect-error A structurally snapshot-shaped object must include its revision.
    const missingRevision: WorkspaceSnapshot = {
      manifest: snapshot.manifest, services: snapshot.services, scenarios: snapshot.scenarios,
      fixtures: snapshot.fixtures, sources: snapshot.sources, getService: snapshot.getService,
      getScenario: snapshot.getScenario, getFixture: snapshot.getFixture,
    };
    // @ts-expect-error An accepted snapshot's revision is immutable.
    snapshot.revision = revision;
    // @ts-expect-error The revision exists only on the accepted snapshot.
    const duplicateRevision = result.revision;
    // @ts-expect-error Source metadata exposes no raw revision framing.
    const framing = snapshot.sources[0]?.frame;
    // @ts-expect-error An accepted snapshot exposes no retained fixture byte arrays.
    const bytes = snapshot.fixtureSources;
    const path: WorkspaceSource | undefined = snapshot.sources[0];
    const fixture: ReadonlyJsonValue | undefined = snapshot.getFixture('fixtures/data.json');
    const service = snapshot.getService('example');
    const scenario = snapshot.getScenario('example');
    const first = service?.rules[0];
    // @ts-expect-error The public manifest fields are readonly.
    snapshot.manifest.name = 'mutated';
    // @ts-expect-error The service collection does not expose mutating array methods.
    snapshot.services.pop();
    // @ts-expect-error Entries in the immutable fixture dictionary cannot be replaced.
    snapshot.fixtures['fixtures/data.json'] = null;
    // @ts-expect-error Source metadata has no owned filesystem handle.
    const handle = path?.handle;
    // @ts-expect-error Lookup methods are readonly snapshot properties.
    snapshot.getFixture = () => null;
    if (path !== undefined) {
      // @ts-expect-error Public logical source paths are immutable.
      path.path = 'other';
    }
    if (scenario !== undefined) {
      // @ts-expect-error Scenario lookups preserve immutable step collections.
      scenario.steps.pop();
    }
    if (service?.initialState !== undefined) {
      // @ts-expect-error Nested initial state cannot be assigned through the snapshot.
      service.initialState.counter = 1;
    }
    if (first?.response?.bodyTemplate?.kind === 'literal') {
      // @ts-expect-error The template literal cannot be replaced.
      first.response.bodyTemplate.value = null;
    }
    // @ts-expect-error A lookup may miss and return undefined.
    const requiredFixture: ReadonlyJsonValue = snapshot.getFixture('missing');
  } else if (result.status === 'compatibility') {
    const bytes: Uint8Array | undefined = result.sources[0]?.copyOriginalBytes();
    // @ts-expect-error Compatibility results do not carry an ordinary accepted revision.
    const revision = result.revision;
    // @ts-expect-error Compatibility results cannot expose a supported snapshot.
    const snapshot = result.snapshot;
  } else {
    // @ts-expect-error Failed loads cannot publish a revision.
    const revision = result.revision;
    // @ts-expect-error Failed loads cannot expose a supported snapshot.
    const snapshot = result.snapshot;
  }
  // @ts-expect-error A public candidate cannot satisfy the accepted snapshot shape.
  const snapshot: WorkspaceSnapshot = candidate;
  // @ts-expect-error The complete API cannot be called with a forged token.
  await loadWorkspace({});
  // @ts-expect-error The complete API never authorizes a raw path.
  await loadWorkspace('studio.json');
  // @ts-expect-error Cancellation must use AbortSignal.
  await loadWorkspace(root, { signal: false });
}

// @ts-expect-error No public function hashes arbitrary caller-created snapshot shapes.
const hash = storage.hashAcceptedWorkspace;
// @ts-expect-error No public operation turns an arbitrary candidate into an accepted snapshot.
const finalize = storage.finalizeCandidate;
// @ts-expect-error Consumers cannot bypass loading to supply arbitrary frame records.
const frame = storage.hashRevisionRecords;
// @ts-expect-error The integrated save operation is private to Storage.
const save = storage.saveWorkspace;
// @ts-expect-error Write authorization and grant issuance are private to Storage.
const writeAuthority = storage.writeAuthorization;
// @ts-expect-error Consumers cannot construct or execute private replacement plans.
const planner = storage.planWorkspaceSave;
// @ts-expect-error The replacement adapter cannot be used to qualify arbitrary files.
const qualify = storage.createReplacementPrimitives;
// @ts-expect-error The qualified composition seam is private to controlled Storage tests.
const saver = storage.createWorkspaceSaver;

function isReadonlyArray(item: ReadonlyJsonValue): item is readonly ReadonlyJsonValue[] {
  return Array.isArray(item);
}

function inspectNestedJson(item: ReadonlyJsonValue): void {
  if (!isReadonlyArray(item)) return;
  const nested = item[0];
  if (nested !== undefined && nested !== null && typeof nested === 'object' && !isReadonlyArray(nested)) {
    // @ts-expect-error An object inside a fixture array has a readonly index signature.
    nested['count'] = 1;
  }
  // @ts-expect-error The narrowed JSON array cannot have indexed elements replaced.
  item[0] = 2;
}
