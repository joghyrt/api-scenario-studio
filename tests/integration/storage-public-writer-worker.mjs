import assert from 'node:assert/strict';
import process from 'node:process';
import { authorizeWorkspaceRoot, openWorkspaceEditing } from '@api-scenario-studio/storage';

const [, , path, name] = process.argv;
const authorized = await authorizeWorkspaceRoot(path, () => true);
assert.equal(authorized.status, 'authorized');
const editing = openWorkspaceEditing(authorized.root);
assert.equal(editing.status, 'opened');
const opened = await editing.openDefinition({ kind: 'service', path: 'services/catalog.json', id: 'catalog' });
assert.equal(opened.status, 'opened');
const draft = JSON.stringify({ ...opened.definition, name });
assert.equal(opened.editor.setDraft(draft), true);

async function invoke(command) {
  if (command === 'save') {
    const result = await opened.editor.save(() => true);
    process.send({ event: 'attempt', ...result, draft: opened.editor.getDraft() });
  } else if (command === 'close') {
    process.send({ event: 'closed', outcome: await editing.close() });
    process.disconnect();
  }
}

process.on('message', (command) => {
  invoke(command).catch((error) => {
    process.exitCode = 1;
    process.stderr.write(String(error) + '\n');
    process.disconnect();
  });
});
process.send({ event: 'ready', revision: opened.editor.revision });
