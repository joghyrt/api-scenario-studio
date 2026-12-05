import assert from 'node:assert/strict';
import test from 'node:test';
import { createSecurity } from '../dist/security.js';

function request(name, values) {
  return { raw: { rawHeaders: values.flatMap((value) => [name, value]) } };
}

function reply() {
  return {
    status: 200,
    code(status) {
      this.status = status;
      return this;
    },
    send(body) {
      return { status: this.status, body };
    },
  };
}

test('a process owns one bootstrap exchange and issues independent credentials', () => {
  const first = createSecurity();
  const second = createSecurity();
  const header = 'x-studio-bootstrap';

  assert.notEqual(first.launchToken, second.launchToken);
  assert.equal(first.exchange(request(header, [first.launchToken, first.launchToken]), reply()).status, 401);
  assert.equal(first.exchange(request(header, [second.launchToken]), reply()).status, 401);
  const accepted = first.exchange(request(header, [first.launchToken]), reply());
  assert.equal(accepted.status, 200);
  assert.equal(new Set([first.launchToken, accepted.body.sessionToken, accepted.body.csrfToken]).size, 3);
  assert.equal(first.exchange(request(header, [first.launchToken]), reply()).status, 401);
  assert.equal(second.exchange(request(header, [second.launchToken]), reply()).status, 200);
});
