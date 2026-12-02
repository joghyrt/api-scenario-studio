import assert from 'node:assert/strict';
import test from 'node:test';
import {
  validateJsonValue, validateScenarioDefinition, validateScenarioStructure,
  validateServiceDefinition, validateServiceStructure, validateWorkspaceManifest,
} from '@api-scenario-studio/validation';

const manifest = (properties = {}) => ({
  schemaVersion: 1, id: 'checkout-test', name: 'Checkout', services: [], scenarios: [], ...properties,
});
const rule = (properties = {}) => ({
  id: 'rule', priority: 0, match: { method: 'ANY', path: '/' }, response: { status: 200 }, ...properties,
});
const service = (rules = [rule()], properties = {}) => ({
  schemaVersion: 1, id: 'test-service', name: 'Service', listen: { port: 0 }, rules, ...properties,
});
const request = (properties = {}) => ({ serviceId: 'target', method: 'GET', path: '/', timeoutMs: 1, ...properties });
const target = (targetTemplate, properties = {}) => ({ serviceId: 'target', method: 'GET', targetTemplate, timeoutMs: 1, ...properties });
const step = (properties = {}) => ({ id: 'step', request: request(), assertions: [], ...properties });
const scenario = (steps = [step()]) => ({ schemaVersion: 1, id: 'scenario', name: 'Scenario', steps });
const lookup = (source, pointer, properties) => ({ kind: 'lookup', source, pointer, ...properties });
const response = (properties = {}) => service([rule({ response: { status: 200, ...properties } })]);
const match = (properties = {}) => service([rule({ match: { method: 'GET', path: '/', ...properties } })]);
const outgoing = (properties) => scenario([step({ request: request(properties) })]);

function accepts(validate, input) {
  const snapshot = JSON.stringify(input);
  const result = validate(input);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(JSON.stringify(result.value), snapshot);
  assert.equal(JSON.stringify(input), snapshot);
  return result.value;
}

function rejects(validate, input, code, path, exact = true) {
  const result = validate(input);
  assert.equal(result.ok, false, 'Expected validation failure');
  assert.equal('value' in result, false);
  assert.ok(result.diagnostics.some((issue) =>
    issue.code === code && issue.path === path && issue.pathExact === exact), JSON.stringify(result.diagnostics));
  return result;
}

test('identifier and display-name grammar preserves accepted spelling and reserved UUID shape', () => {
  for (const id of ['a','one-two','0'.repeat(64),'550e8400-e29b-11d4-a716-446655440000','550e8400-e29b-81d4-b716-446655440000']) {
    accepts(validateWorkspaceManifest, manifest({ id, name: '  Виджет \u{1f601}  ' }));
  }
  for (const id of ['','UPPER','a--b','-a','a-','a\n','å','x'.repeat(65),'00000000-0000-0000-0000-000000000000',
    'ffffffff-ffff-ffff-ffff-ffffffffffff','550e8400-e29b-41d4-7716-446655440000','550e8400-e29b-91d4-a716-446655440000']) {
    rejects(validateWorkspaceManifest, manifest({ id }), 'INVALID_IDENTIFIER', '/id');
  }
  rejects(validateWorkspaceManifest, manifest({ id: 'constructor' }), 'UNSAFE_PROPERTY', '/id');
  rejects(validateWorkspaceManifest, manifest({ name: '\t\u00a0' }), 'INVALID_VALUE', '/name');
  rejects(validateScenarioDefinition, outgoing({ serviceId: 'bad ID' }), 'INVALID_IDENTIFIER', '/steps/0/request/serviceId');
});

test('scoped identifier uniqueness points at the later occurrence', () => {
  rejects(validateServiceDefinition, service([rule(), rule()]), 'DUPLICATE_IDENTIFIER', '/rules/1/id');
  rejects(validateScenarioDefinition, scenario([step(), step()]), 'DUPLICATE_IDENTIFIER', '/steps/1/id');
  accepts(validateScenarioDefinition, scenario([step(), step({ id: 'step-2' })]));
});

test('portable references preserve spelling and detect case collisions across collections', () => {
  accepts(validateWorkspaceManifest, manifest({ services: ['Abc/SVC.json','foo.bar','...a/_safe-0'], fixtures: ['x/.hidden'] }));
  for (const path of ['','/a','C:/x','C:a','\\a','\\\\host\\share','\\\\?\\C:\\x','a\\b','a//b','a/','a/./b',
    'a/../b','../b','x/%2e%2e/y','x/a.','x/a ', 'x/NUL.txt','x/com0','x/Lpt9.json','x/CONIN$',
    'x/.STUDIO-LOCAL/file','x/name:stream', 'a/\0b','a/å']) {
    rejects(validateWorkspaceManifest, manifest({ services: [path] }), 'INVALID_RELATIVE_PATH', '/services/0');
  }
  rejects(validateWorkspaceManifest, manifest({ services: ['A/S.json'], scenarios: ['a/s.JSON'] }), 'DUPLICATE_REFERENCE', '/scenarios/0');
  rejects(validateWorkspaceManifest, manifest({ fixtures: ['x', 'x'] }), 'DUPLICATE_REFERENCE', '/fixtures/1');
});

test('numeric conditions preserve integer, finite JSON and exact endpoint behavior', () => {
  for (const seed of [0, 0xffff_ffff]) accepts(validateWorkspaceManifest, manifest({ defaults: { seed } }));
  for (const seed of [-1, 0x1_0000_0000]) rejects(validateWorkspaceManifest, manifest({ defaults: { seed } }), 'INVALID_VALUE', '/defaults/seed');
  for (const port of [0, 1024, 65535]) accepts(validateServiceDefinition, service([], { listen: { port } }));
  for (const port of [-1, 1, 1023, 65536]) rejects(validateServiceDefinition, service([], { listen: { port } }), 'INVALID_VALUE', '/listen/port');
  for (const priority of [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]) accepts(validateServiceDefinition, service([rule({ priority })]));
  for (const priority of [Number.MIN_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER + 1]) {
    rejects(validateServiceDefinition, service([rule({ priority })]), 'INVALID_VALUE', '/rules/0/priority');
  }
  for (const [status, delayMs] of [[200, 0], [599, 10000]]) accepts(validateServiceDefinition, response({ status, delayMs, body: 0.125 }));
  rejects(validateServiceDefinition, response({ status: 199 }), 'INVALID_VALUE', '/rules/0/response/status');
  rejects(validateServiceDefinition, response({ delayMs: 10001 }), 'INVALID_VALUE', '/rules/0/response/delayMs');
  accepts(validateScenarioDefinition, scenario([step({ request: request({ timeoutMs: 30000 }), assertions: [{kind:'status', equals:100}, {kind:'status',equals:599}] })]));
  rejects(validateScenarioDefinition, outgoing({ timeoutMs: 30001 }), 'INVALID_VALUE', '/steps/0/request/timeoutMs');
  rejects(validateScenarioDefinition, scenario([step({ assertions: [{ kind:'status', equals:99 }] })]), 'INVALID_VALUE', '/steps/0/assertions/0/equals');
});

test('logical timestamps use the exact UTC grammar and Gregorian leap-year rules', () => {
  for (const logicalStart of ['0001-01-01T00:00:00.000Z','2000-02-29T23:59:59.999Z','2024-02-29T23:59:59.999Z','2026-01-01T00:00:00.000Z','9999-12-31T23:59:59.999Z']) {
    accepts(validateWorkspaceManifest, manifest({ defaults: { logicalStart } }));
  }
  for (const logicalStart of ['0000-01-01T00:00:00.000Z','+010000-01-01T00:00:00.000Z','1900-02-29T00:00:00.000Z',
    '2026-02-29T00:00:00.000Z','2026-04-31T00:00:00.000Z','2026-00-01T00:00:00.000Z','2026-13-01T00:00:00.000Z',
    '2026-01-00T00:00:00.000Z','2026-01-01T24:00:00.000Z','2026-01-01T00:60:00.000Z','2026-01-01T00:00:60.000Z',
    '2026-01-01T00:00:00.000+00:00','2026-01-01T00:00:00Z','2026-01-01t00:00:00.000z']) {
    rejects(validateWorkspaceManifest, manifest({ defaults: { logicalStart } }), 'INVALID_TIMESTAMP', '/defaults/logicalStart');
  }
});

test('HTTP methods accept extension tokens and reserve ANY for matches', () => {
  for (const method of ['PROPFIND','Foo-Bar','CONNECT','lower','HEAD']) accepts(validateScenarioDefinition, outgoing({ method }));
  accepts(validateServiceDefinition, match({ method: 'aNy' }));
  for (const method of ['ANY','aNy','','GET ','GÉT','GET:','GET\n','GE/T']) {
    rejects(validateScenarioDefinition, outgoing({ method }), 'INVALID_HTTP_METHOD', '/steps/0/request/method');
  }
  rejects(validateServiceDefinition, match({ method: 'bad method' }), 'INVALID_HTTP_METHOD', '/rules/0/match/method');
});

test('match paths keep raw spelling and validate placeholders and single decoded segments', () => {
  for (const path of ['/','/a','/a/','/{Ab_1}/{ab_1}','/%61','/%E2%82%AC','/%252F','/%7Bfoo%7D']) {
    accepts(validateServiceDefinition, match({ path }));
  }
  for (const path of ['//a','/a//b','/a//','/%','/%ZZ','/%C0%AF','/%ED%A0%80','/%2f','/%5c','/.','/%2e%2e','/%7f','/%C2%85','/é',
    '/a?query=1','/a#x','/prefix-{id}','a','/a\\b']) {
    rejects(validateServiceDefinition, match({ path }), 'INVALID_REQUEST_TARGET', '/rules/0/match/path');
  }
  rejects(validateServiceDefinition, match({ path: '/{id}/{id}' }), 'DUPLICATE_IDENTIFIER', '/rules/0/match/path');
  rejects(validateServiceDefinition, match({ path: '/{constructor}' }), 'UNSAFE_PROPERTY', '/rules/0/match/path');
  rejects(validateServiceDefinition, match({ path: '/{wrong-name}' }), 'INVALID_IDENTIFIER', '/rules/0/match/path');
});

test('scenario origin-form validates query grammar separately and enforces exact ASCII wire bytes', () => {
  for (const path of ['/','/?','/a/','/a?tag=one&tag=two','/a?bare&empty=&x=%2F%5c+%20','/a?q=a=b/?','/a?%26=%3D', '/'.padEnd(8192,'a')]) {
    accepts(validateScenarioDefinition, outgoing({ path }));
  }
  for (const path of ['//example','https://example/a','*','/a#','/a\\b','/a/%2f','/a/%5C','/%2e','//','/a?=x','/a?&x','/a?x&',
    '/a?x&&y','/a?x=%C0%AF','/a?x=%ZZ','/a?x=%00','/a?x=\n','/a?x=raw space']) {
    rejects(validateScenarioDefinition, outgoing({ path }), 'INVALID_REQUEST_TARGET', '/steps/0/request/path');
  }
  rejects(validateScenarioDefinition, outgoing({ path: '/?%63onstructor=x' }), 'UNSAFE_PROPERTY', '/steps/0/request/path');
  rejects(validateScenarioDefinition, outgoing({ path: '/'.padEnd(8193,'a') }), 'RESOURCE_LIMIT_EXCEEDED', '/steps/0/request/path');
  rejects(validateServiceDefinition, match({ path: '/'.padEnd(8193,'a') }), 'RESOURCE_LIMIT_EXCEEDED', '/rules/0/match/path');
});

test('pointer syntax accepts empty, object indices and single-pass escapes within bounds', () => {
  const check = (pointer) => match({ body: [{ op:'exists', pointer }] });
  for (const pointer of ['', '/', '/a~1b/~0key/', '/~01','/%63onstructor','/01/-','/x'.repeat(64),'/'+'x'.repeat(4095)]) accepts(validateServiceDefinition, check(pointer));
  for (const pointer of ['x','#/a','/~2','/~','/a~10~']) {
    rejects(validateServiceDefinition, check(pointer), 'INVALID_JSON_POINTER', '/rules/0/match/body/0/pointer');
  }
  for (const pointer of ['/constructor','/a/__proto__','/prototype']) {
    rejects(validateServiceDefinition, check(pointer), 'UNSAFE_PROPERTY', '/rules/0/match/body/0/pointer');
  }
  for (const pointer of ['/x'.repeat(65),'/'+'x'.repeat(4096)]) {
    rejects(validateServiceDefinition, check(pointer), 'RESOURCE_LIMIT_EXCEEDED', '/rules/0/match/body/0/pointer');
  }
});

test('state effects constrain root mutations and static state bytes', () => {
  const effects = (effects) => service([rule({ effects })]);
  accepts(validateServiceDefinition, effects([{ op:'set', pointer:'', value:{ x: null } },{ op:'remove', pointer:'/-' },{ op:'increment', pointer:'/01', value:1.5 }]));
  for (const op of ['remove','increment']) {
    rejects(validateServiceDefinition, effects([op === 'remove' ? {op, pointer:''} : {op, pointer:'', value:1}]), 'INVALID_JSON_POINTER', '/rules/0/effects/0/pointer');
  }
  rejects(validateServiceDefinition, effects([{ op:'set', pointer:'', value:[] }]), 'INVALID_VALUE', '/rules/0/effects/0/value');
  for (const n of [1_048_567,1_048_568,1_048_569]) {
    const input = service([], { initialState: { x: 'a'.repeat(n) } });
    if (n <= 1_048_568) accepts(validateServiceDefinition,input);
    else rejects(validateServiceDefinition,input,'RESOURCE_LIMIT_EXCEEDED','/initialState');
  }
});

test('header name and value checks preserve ordering, redact keys and reject cross-map conflicts', () => {
  accepts(validateServiceDefinition, response({ headers: { 'X-Example':['',' two\t'], 'Content-Length':'10' } }));
  for (const data of [
    { headers: { 'x-private credential':'value' } },
    { headers: { 'x-private\r\ninjected':'value' } },
    { headers: { 'x-private':['secret\r\nInjected: true'] } },
    { headers: { 'X-Private':'one', 'x-private':'two' } },
    { headers: { 'x-private':'one' }, headerTemplates: { 'X-Private':{kind:'single', parts:['two']} } },
    { headerTemplates: { 'content-type':{kind:'single', parts:['application/json']} } },
    { headers: { 'x-private':'é' } },
  ]) {
    const hasHeaderTemplate = 'headerTemplates' in data;
    const failure = rejects(validateServiceDefinition, response(data), 'INVALID_HEADER',
      hasHeaderTemplate ? '/rules/0/response/headerTemplates' : '/rules/0/response/headers', false);
    assert.doesNotMatch(JSON.stringify(failure), /private|credential|injected|secret/i);
  }
  rejects(validateServiceDefinition, response({headers:{Constructor:'x'}}), 'UNSAFE_PROPERTY','/rules/0/response/headers',false);
});

test('header counts and static bytes include every occurrence and CRLF overhead', () => {
  for (const n of [127,128,129]) {
    const definition = response({ headers: { x: Array(n).fill('') } });
    if (n <= 128) accepts(validateServiceDefinition,definition);
    else rejects(validateServiceDefinition,definition,'RESOURCE_LIMIT_EXCEEDED','/rules/0/response');
  }
  for (const n of [16376,16377,16378]) {
    for (const data of [
      { headers: { x: 'a'.repeat(n) } },
      { headerTemplates: { x: { kind:'single',parts:['a'.repeat(n)] } } },
    ]) {
      if (n <= 16377) accepts(validateServiceDefinition,response(data));
      else rejects(validateServiceDefinition,response(data),'RESOURCE_LIMIT_EXCEEDED','/rules/0/response');
    }
  }
});

test('content modes permit JSON and UTF-8 scalar text with singleton Content-Type', () => {
  for (const type of ['application/json','Application/vnd.test+JSON ; Charset = "utf-8"','application/x+json;charset=utf-8']) {
    for (const body of [null, true, 1.5, ['x'], {toString:'x',valueOf:7}, 'literal']) {
      accepts(validateServiceDefinition, response({ headers:{'Content-Type':[type]}, body }));
    }
  }
  accepts(validateServiceDefinition, response({headers:{'Content-Type':'text/plain \t; charset=utf-8'},body:'é😀'}));
  accepts(validateServiceDefinition, response({headers:{'Content-Type':'arbitrary; on absent body'}}));
  for (const type of ['image/png','application/+json','text/plain; charset=latin1','application/json; unknown=yes','text/plain; charset=utf-8; charset=utf-8']) {
    rejects(validateServiceDefinition,response({headers:{'Content-Type':type},body:null}),'INVALID_HEADER','/rules/0/response/headers',false);
  }
  rejects(validateServiceDefinition,response({headers:{'Content-Type':['a','b']}}),'INVALID_HEADER','/rules/0/response/headers',false);
  rejects(validateScenarioDefinition,outgoing({headers:{'Content-Type':'text/plain'},body:null}), 'INVALID_VALUE', '/steps/0/request/body');
  for (const body of [null,{},'\ud800']) {
    rejects(validateServiceDefinition,response({headers:{'Content-Type':'text/plain'},body}),'INCOMPATIBLE_RESPONSE_BODY','/rules/0/response/body');
  }
});

test('body bytes count actual text, multibyte and JSON escapes for response, request and static AST', () => {
  const max = 1_048_576;
  for (const [body, type] of [['é'.repeat(max/2),'text/plain'],['\n'.repeat((max-2)/2),'application/json']]) {
    const headers = {'Content-Type':type};
    accepts(validateServiceDefinition,response({headers,body}));
    rejects(validateServiceDefinition,response({headers,body:body+'x'}),'RESOURCE_LIMIT_EXCEEDED','/rules/0/response/body');
    accepts(validateScenarioDefinition,outgoing({headers,body}));
    rejects(validateScenarioDefinition,outgoing({headers,body:body+'x'}),'RESOURCE_LIMIT_EXCEEDED','/steps/0/request/body');
    accepts(validateServiceDefinition,response({headers,bodyTemplate:{kind:'literal',value:body}}));
    rejects(validateServiceDefinition,response({headers,bodyTemplate:{kind:'literal',value:body+'x'}}),'RESOURCE_LIMIT_EXCEEDED','/rules/0/response/bodyTemplate');
  }
});

test('body-free responses reject explicit null and templates including later sequence entries', () => {
  for (const status of [204,205,304]) {
    accepts(validateServiceDefinition,response({status}));
    rejects(validateServiceDefinition,response({status,body:null}),'INCOMPATIBLE_RESPONSE_BODY','/rules/0/response/body');
    rejects(validateServiceDefinition,response({status,bodyTemplate:{kind:'literal',value:null}}),'INCOMPATIBLE_RESPONSE_BODY','/rules/0/response/bodyTemplate');
  }
  for (const policy of ['repeatLast','cycle','exhaust']) {
    const definition = service([{id:'rule',priority:0,match:{method:'HEAD',path:'/'},
      sequence:{policy,responses:[{status:200,body:'valid'},{status:205,body:null}]}}]);
    rejects(validateServiceDefinition,definition,'INCOMPATIBLE_RESPONSE_BODY','/rules/0/sequence/responses/1/body');
  }
});

test('predicate and assertion grammars distinguish headers, query names and JSON operands', () => {
  accepts(validateServiceDefinition,match({
    headers:[{name:'X-a',op:'oneOf',value:['tab\t','tab\t']}],
    query:[{name:'space and +',op:'contains',value:'text'}],
    body:[{pointer:'',op:'oneOf',value:[{toString:'x',valueOf:1},{toString:'x',valueOf:1},null]}],
    state:[{pointer:'/',op:'exists'}],
  }));
  rejects(validateServiceDefinition,match({query:[{name:'constructor',op:'exists'}]}),'UNSAFE_PROPERTY','/rules/0/match/query/0/name');
  rejects(validateServiceDefinition,match({query:[{name:'\ud800',op:'exists'}]}),'INVALID_VALUE','/rules/0/match/query/0/name');
  rejects(validateServiceDefinition,match({headers:[{name:'x-name',op:'oneOf',value:['good','bad\r\n']}]}),'INVALID_HEADER','/rules/0/match/headers/0/value/1');
  rejects(validateScenarioDefinition,scenario([step({assertions:[{kind:'header',name:'x header',op:'exists'}]})]),'INVALID_HEADER','/steps/0/assertions/0/name');
  rejects(validateScenarioDefinition,scenario([step({assertions:[{kind:'json',pointer:'/x~3',op:'exists'}]})]),'INVALID_JSON_POINTER','/steps/0/assertions/0/pointer');
});

test('template AST supports approved nodes, pointer shapes and inert literal and default data', () => {
  const definition = service([rule({
    match:{method:'GET',path:'/{id}'},response:{status:200,bodyTemplate:{kind:'object',fields:{
      intro:{kind:'literal',value:{kind:'lookup',source:'unknown',toString:'own'}},
      list:{kind:'array',items:[lookup('state','',{default:{kind:'lookup',source:'unknown'}}),lookup('fixture','')]},
      result:{kind:'string',parts:[lookup('request.path','/id'),lookup('request.query','/tags/0',{default:'missing'})]},
      compound:lookup('request.query','/tags'),
      runtime:lookup('run','/Earlier/data',{default:null}),
    }},headerTemplates:{x:{kind:'repeat',values:[['start'],[lookup('request.path','/id')]]}}},
  })]);
  accepts(validateServiceDefinition,definition);
  accepts(validateServiceDefinition,response({body:{kind:'lookup',source:'process',text:'{{run:/secret}}',valueOf:'literal'}}));
  accepts(validateServiceDefinition,response({bodyTemplate:lookup('state','/absent',{default:null})}));
  rejects(validateServiceDefinition,response({bodyTemplate:lookup('request.path','/undeclared')}), 'INVALID_TEMPLATE', '/rules/0/response/bodyTemplate/pointer');
  rejects(validateServiceDefinition,response({bodyTemplate:lookup('state','/constructor')}),'UNSAFE_PROPERTY','/rules/0/response/bodyTemplate/pointer');
  rejects(validateServiceDefinition,response({bodyTemplate:lookup('run','')}),'INVALID_TEMPLATE','/rules/0/response/bodyTemplate/pointer');
  rejects(validateServiceDefinition,response({bodyTemplate:{kind:'string',parts:[lookup('request.query','/tags')]}}),
    'INVALID_TEMPLATE','/rules/0/response/bodyTemplate/parts/0/pointer');
  rejects(validateServiceDefinition,response({headers:{'Content-Type':'text/plain'},bodyTemplate:{kind:'array',items:[]}}),
    'INVALID_TEMPLATE','/rules/0/response/bodyTemplate');
  rejects(validateServiceDefinition,response({headers:{'Content-Type':'text/plain'},bodyTemplate:lookup('state','/x',{default:null})}),
    'INVALID_TEMPLATE','/rules/0/response/bodyTemplate/default');
  rejects(validateServiceDefinition,response({headerTemplates:{x:{kind:'single',parts:[lookup('fixture','/x',{default:'bad\n'})]}}}),
    'INVALID_TEMPLATE','/rules/0/response/headerTemplates',false);
});

test('scenario captures are case-sensitive, single-assignment and earlier-only even with defaults', () => {
  const first = step({ captures:[{name:'Earlier',pointer:''},{name:'earlier',pointer:'/a~1b'}] });
  const second = step({ id:'second', request:request({bodyTemplate:lookup('run','/Earlier/value',{default:null})}) });
  accepts(validateScenarioDefinition,scenario([first,second]));
  rejects(validateScenarioDefinition,scenario([second,first]),'INVALID_TEMPLATE','/steps/0/request/bodyTemplate/pointer');
  rejects(validateScenarioDefinition,scenario([step({captures:first.captures,request:second.request})]),'INVALID_TEMPLATE','/steps/0/request/bodyTemplate/pointer');
  rejects(validateScenarioDefinition,scenario([first,step({id:'second',captures:[{name:'Earlier',pointer:'/x'}]})]),
    'DUPLICATE_IDENTIFIER','/steps/1/captures/0/name');
  for (const name of ['bad-name','0abc','a'.repeat(65)]) {
    rejects(validateScenarioDefinition,scenario([step({captures:[{name,pointer:''}]})]),'INVALID_IDENTIFIER','/steps/0/captures/0/name');
  }
  rejects(validateScenarioDefinition,scenario([step({captures:[{name:'__proto__',pointer:''}]})]),'UNSAFE_PROPERTY','/steps/0/captures/0/name');
  for (const source of ['state','request.path','request.query']) {
    rejects(validateScenarioDefinition,outgoing({bodyTemplate:lookup(source,'/valid')}),'INVALID_TEMPLATE','/steps/0/request/bodyTemplate/source');
  }
  accepts(validateScenarioDefinition,outgoing({bodyTemplate:lookup('fixture','')}));
});

test('target templates check static components and percent-encoded byte bounds without lookup evaluation', () => {
  const checked = (template) => scenario([step({ request: target(template) })]);
  accepts(validateScenarioDefinition,checked({segments:[],query:[{name:'tag',value:['é','?']},{name:'tag'},{name:'space name',value:['']}]}));
  accepts(validateScenarioDefinition,checked({segments:[[lookup('fixture','/unavailable')],['', 'a']],trailingSlash:true}));
  for (const segments of [[['']], [['.','.']], [['a/b']], [['\\']], [['\t']], [['\ud800']]]) {
    assert.equal(validateScenarioDefinition(checked({segments})).ok,false);
  }
  rejects(validateScenarioDefinition,checked({segments:[],trailingSlash:true}),'INVALID_TEMPLATE','/steps/0/request/targetTemplate/trailingSlash');
  rejects(validateScenarioDefinition,checked({segments:[],query:[{name:'constructor'}]}),'UNSAFE_PROPERTY','/steps/0/request/targetTemplate/query/0/name');
  rejects(validateScenarioDefinition,checked({segments:[],query:[{name:'x',value:['\u0080']}]}),'INVALID_TEMPLATE','/steps/0/request/targetTemplate/query/0/value/0');
  accepts(validateScenarioDefinition,checked({segments:[['é'.repeat(1365)+'a']]}));
  rejects(validateScenarioDefinition,checked({segments:[['é'.repeat(1365)+'ab']]}),'RESOURCE_LIMIT_EXCEEDED','/steps/0/request/targetTemplate');
});

test('full pipeline returns the earliest failed stage and keeps an owned copy on success', () => {
  const hostile = JSON.parse('{"nested":{"__proto__":9}}');
  rejects(validateWorkspaceManifest, manifest({schemaVersion:2,extensions:hostile}), 'UNSAFE_PROPERTY', '/extensions',false);
  rejects(validateWorkspaceManifest, manifest({schemaVersion:2,unknown:true,id:'invalid!'}), 'SCHEMA_VERSION_UNSUPPORTED_NEWER', '/schemaVersion');
  rejects(validateWorkspaceManifest, manifest({services:1,id:'invalid!'}), 'INVALID_TYPE', '/services');
  assert.equal(validateServiceStructure(response({status:205,body:null})).ok,true);
  assert.equal(validateScenarioStructure(outgoing({method:'ANY'})).ok,true);
  rejects(validateServiceDefinition,response({status:205,body:null}),'INCOMPATIBLE_RESPONSE_BODY','/rules/0/response/body');
  const input = manifest({ services:['a'],extensions:{ nested:[{key:'literal'}] }});
  const value = accepts(validateWorkspaceManifest,input);
  assert.notStrictEqual(value,input);
  assert.notStrictEqual(value.extensions.nested[0],input.extensions.nested[0]);
  assert.equal(Object.getPrototypeOf(value.extensions.nested[0]),null);
  const shared = { x: 1 };
  assert.equal(validateJsonValue({a:shared,b:shared}).ok,false);
  assert.equal(validateWorkspaceManifest(manifest()).ok,true);
});

test('semantic diagnostic truncation counts distinct errors after privacy redaction', () => {
  for (const count of [31,32,33,128]) {
    const entries = Array.from({length:count},(_,i)=>['x-private~'+i,'line\r\n']);
    const input = response({ headers:Object.fromEntries(entries) });
    const first = validateServiceDefinition(input);
    assert.equal(first.ok,false);
    assert.equal(first.diagnostics.length,Math.min(count,32));
    assert.equal(first.truncated,count>32);
    assert.equal(first.diagnostics.at(-1).code,count>32?'DIAGNOSTICS_TRUNCATED':'INVALID_HEADER');
    assert.equal(first.diagnostics[0].path,'/rules/0/response/headers');
    assert.equal(first.diagnostics[0].pathExact,false);
    assert.deepEqual(validateServiceDefinition(input),first);
  }
});

test('large valid and invalid definitions bound results without losing incoming order', {timeout: 10000}, () => {
  const rules = Array.from({length:10000},(_,i)=>rule({id:'rule-'+i}));
  const value = accepts(validateServiceDefinition,service(rules));
  assert.equal(value.rules.at(-1).id,'rule-9999');
  const refs = Array.from({length:30000},(_,i)=>'data/'+i);
  accepts(validateWorkspaceManifest,manifest({services:refs}));
  refs[0] = 'incorrect?name';
  rejects(validateWorkspaceManifest,manifest({services:refs}),'INVALID_RELATIVE_PATH','/services/0');
});
