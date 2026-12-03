export type EditorPreconditionCode = 'INVALID_SUBMISSION' | 'MISSING_EXPECTED_REVISION' | 'INVALID_EXPECTED_REVISION'
  | 'MISSING_EDIT_BASE' | 'UNRELATED_EDIT_BASE' | 'EDIT_BASE_EXPIRED' | 'EDITOR_CLOSED' | 'OPENING_REVISION_MISMATCH'
  | 'ROOT_CHANGED' | 'RECONCILIATION_REQUIRED' | 'SNAPSHOT_BUSY' | 'CONSENT_EXPIRED' | 'ABORTED';

export class EditorPreconditionFailure extends Error {
  constructor(readonly code: EditorPreconditionCode) {
    super(code);
  }
}

function value(descriptor: PropertyDescriptor | undefined): unknown {
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

/** Read own data only. The caller must spend the grant before invoking this boundary. */
export function readEditorRequest(request: unknown, generation: object) {
  if (typeof request !== 'object' || request === null) throw new EditorPreconditionFailure('INVALID_SUBMISSION');
  let revision: PropertyDescriptor | undefined;
  let base: PropertyDescriptor | undefined;
  try {
    const prototype: unknown = Object.getPrototypeOf(request);
    if ((prototype !== null && prototype !== Object.prototype) || Array.isArray(request)
      || value(Object.getOwnPropertyDescriptor(request, 'generation')) !== generation) {
      throw new EditorPreconditionFailure('INVALID_SUBMISSION');
    }
    revision = Object.getOwnPropertyDescriptor(request, 'expectedRevision');
    base = Object.getOwnPropertyDescriptor(request, 'editBase');
  } catch {
    throw new EditorPreconditionFailure('INVALID_SUBMISSION');
  }
  if (revision === undefined) throw new EditorPreconditionFailure('MISSING_EXPECTED_REVISION');
  if (base === undefined) throw new EditorPreconditionFailure('MISSING_EDIT_BASE');
  const expectedRevision = value(revision);
  if (typeof expectedRevision !== 'string' || expectedRevision.length !== 64 || !/^[0-9a-f]{64}$/.test(expectedRevision)) {
    throw new EditorPreconditionFailure('INVALID_EXPECTED_REVISION');
  }
  return { expectedRevision, editBase: value(base) };
}
