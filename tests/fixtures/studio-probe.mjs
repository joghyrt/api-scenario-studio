import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const previewSecrets = [
  'synthetic-password-for-preview',
  'synthetic-access-token-for-preview',
  'synthetic-plain-text-for-preview',
  'synthetic-oversized-json-for-preview',
];

export async function makeProbeWorkspace(directory) {
  const checkout = fileURLToPath(new URL('../../examples/checkout/', import.meta.url));
  await cp(checkout, directory, { recursive: true });
  const catalog = join(directory, 'services', 'catalog.json');
  const definition = JSON.parse(await readFile(catalog, 'utf8'));
  const product = definition.rules[0];
  const fields = Object.fromEntries(Object.entries(product.response.body)
    .map(([name, value]) => [name, { kind: 'literal', value }]));
  delete product.response.body;
  product.response.bodyTemplate = {
    kind: 'object',
    fields: {
      ...fields,
      name: { kind: 'lookup', source: 'fixture', pointer: '/fixtures~1products.json/products/0/name' },
      Password: { kind: 'literal', value: previewSecrets[0] },
      items: { kind: 'literal', value: [{ ACCESS_Token: previewSecrets[1] }] },
    },
  };
  definition.rules.push(
    {
      id: 'plain-text', priority: 100, match: { method: 'GET', path: '/plain-text' },
      response: { status: 201, headers: { 'content-type': 'text/plain' }, body: previewSecrets[2] },
    },
    {
      id: 'large-body', priority: 100, match: { method: 'GET', path: '/large-body' },
      response: { status: 202, body: { token: previewSecrets[3], visible: 'x'.repeat(32_768) } },
    },
  );
  await writeFile(catalog, JSON.stringify(definition));
}
