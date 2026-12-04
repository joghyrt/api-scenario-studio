import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesBody, matchRequestHead, prepareMatch } from '../dist/matching.js';
import { parseRequestTarget } from '../dist/request-target.js';

test('raw targets preserve literal spellings, decode once and collect query occurrences in order', () => {
  const parsed = parseRequestTarget('/a/%2561/%C3%A9/?key&key=a+b&key=a%20b&%6Bey=%26%3D&z=a=b?c/d');
  assert.deepEqual(parsed.segments, [
    { raw: 'a', decoded: 'a' }, { raw: '%2561', decoded: '%61' },
    { raw: '%C3%A9', decoded: 'é' }, { raw: '', decoded: '' },
  ]);
  assert.deepEqual([...parsed.query], [['key', ['', 'a+b', 'a b', '&=']], ['z', ['a=b?c/d']]]);
  assert.equal(parseRequestTarget('/?').query.size, 0);
  assert.deepEqual(parseRequestTarget('/?toString=ok').query.get('toString'), ['ok']);
});

test('raw target rejection covers invalid encoding, separators and unsafe query names', () => {
  for (const target of [
    '', '*', '//a', '/a//', '/a/%2F', '/a/%5C', '/a/%2e%2e', '/a/%00', '/a/%C0%AF', '/a#x',
    '/a?bad=%f', '/a?bad=%C2%85', '/a?=x', '/a?a&&b', '/a?a&', '/a?%00=x',
    '/a?%5f_proto__=x', '/a?constructor=1', '/a?prototype=1', '/a?name=%FF',
  ]) {
    assert.equal(parseRequestTarget(target), undefined, target);
  }
  assert.ok(parseRequestTarget('/' + 'a'.repeat(8191)));
  assert.equal(parseRequestTarget('/' + 'a'.repeat(8192)), undefined);
});

test('head matching keeps raw literals and nonempty variable segments and checks each predicate', () => {
  const match = prepareMatch({
    method: 'pOsT',
    path: '/%61/{id}/',
    headers: [
      { name: 'X-Choice', op: 'eq', value: 'blue' },
      { name: 'X-Choice', op: 'contains', value: 're' },
    ],
    query: [{ name: 'mode', op: 'oneOf', value: ['full', 'a+b'] }, { name: 'flag', op: 'exists' }],
  });
  const headers = new Map([['x-choice', ['red', 'blue']]]);
  const target = parseRequestTarget('/%61/%E2%9C%93/?mode=bad&mode=a+b&flag');
  assert.equal(matchRequestHead(match, 'POST', target, headers), undefined);
  assert.equal(matchRequestHead(match, 'GET', target, headers), 'METHOD_MISMATCH');
  assert.equal(matchRequestHead(match, 'POST', target, new Map()), 'HEADER_MISMATCH');
  assert.equal(matchRequestHead(match, 'POST', parseRequestTarget('/%61/1/?mode=a%20b&flag'), headers), 'QUERY_MISMATCH');
  for (const path of ['/a/1/', '/%61/1', '/%61/', '/%61/1/a']) {
    assert.equal(matchRequestHead(match, 'POST', parseRequestTarget(path), headers), 'PATH_MISMATCH', path);
  }

  const any = prepareMatch({ method: 'any', path: '/{id}' });
  assert.equal(matchRequestHead(any, 'HEAD', parseRequestTarget('/x'), new Map()), undefined);
  assert.equal(matchRequestHead(any, 'GET', parseRequestTarget('/'), new Map()), 'PATH_MISMATCH');
});

test('body predicates use own JSON members and preserve types, null, and pointer escaping', () => {
  const check = (predicate, body) => matchesBody(prepareMatch({
    method: 'POST', path: '/', body: [predicate],
  }), body);
  const fixture = { 'a/b': { '~key': { '': [null, 2, { a: 1, b: ['green'] }] } }, '01': 'key' };
  const prefix = '/a~1b/~0key/';
  assert.ok(check({ pointer: '', op: 'exists' }, null));
  assert.ok(check({ pointer: '', op: 'eq', value: null }, null));
  assert.equal(check({ pointer: '', op: 'eq', value: null }, undefined), false);
  assert.equal(check({ pointer: '/missing', op: 'eq', value: null }, fixture), false);
  assert.ok(check({ pointer: prefix + '/0', op: 'exists' }, fixture));
  assert.equal(check({ pointer: prefix + '/01', op: 'exists' }, fixture), false);
  assert.equal(check({ pointer: prefix + '/length', op: 'exists' }, fixture), false);
  assert.equal(check({ pointer: prefix + '/999999999999999999999', op: 'exists' }, fixture), false);
  assert.equal(check({ pointer: '/toString', op: 'exists' }, fixture), false);
  assert.ok(check({ pointer: '/01', op: 'eq', value: 'key' }, fixture));
  assert.equal(check({ pointer: prefix + '/1', op: 'eq', value: '2' }, fixture), false);
  assert.equal(check({ pointer: prefix + '/1', op: 'contains', value: '2' }, fixture), false);
  assert.ok(check({ pointer: prefix + '/2/b/0', op: 'contains', value: 'ree' }, fixture));
  assert.ok(check({ pointer: prefix + '/2', op: 'oneOf', value: [null, { b: ['green'], a: 1 }] }, fixture));
  assert.equal(check({ pointer: prefix + '/2', op: 'eq', value: { a: '1', b: ['green'] } }, fixture), false);
  assert.equal(check({ pointer: '', op: 'eq', value: ['a', 'b'] }, ['b', 'a']), false);
  assert.equal(check({ pointer: '', op: 'eq', value: ['x'] }, { 0: 'x' }), false);
  assert.ok(check({ pointer: '/~01', op: 'eq', value: true }, { '~1': true, '/': false }));
});
