import type { AuthorizedWorkspaceRoot, WorkspaceLoadOptions } from '../fs/root.js';
import { continueAuthorizedLoad } from '../load.js';
import type { WorkspaceSnapshot } from '../snapshot.js';
import { admitsTarget, targetPath } from './authorization.js';
import type { DefinitionTarget } from './authorization.js';
import { byteEvidence } from './source-evidence.js';
import type { ByteEvidence } from './source-evidence.js';

interface EditorOpening {
  readonly snapshot: WorkspaceSnapshot;
  readonly selected: ByteEvidence;
  readonly text: string;
}

export function acquireEditorOpening(root: AuthorizedWorkspaceRoot, target: DefinitionTarget, options: WorkspaceLoadOptions) {
  const path = targetPath(target);
  let observed: Omit<EditorOpening, 'snapshot'> | undefined;
  let opening: EditorOpening | undefined;
  return continueAuthorizedLoad(root, options, {
    observe({ bytes, evidence }, _compact, _values, text) {
      if (evidence.source.kind === target.kind && evidence.path === path) observed = { selected: byteEvidence(bytes), text };
    },
    prepare({ documents }) {
      return admitsTarget(documents, target) ? observed : undefined;
    },
    afterVerification(selected, publish) {
      if (selected !== undefined) opening = { ...selected, snapshot: publish() };
      return undefined;
    },
  }).then((result) => result.status === 'continued' ? { status: 'opened' as const, opening } : result);
}
