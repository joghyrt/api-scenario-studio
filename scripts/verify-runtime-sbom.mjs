import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { readBoundedFile, sha256 } from './release/files.mjs';

const cyclonedx15 = [
  ['spdx.schema.json', 12_322, '4f6e2b05c05d26a4f2dc5879fbc2fca94b0a28db46289d0c51345621b71cfbfc'],
  ['jsf-0.82.schema.json', 8_058, '8bae002c25e723db7ee1f26afde680ae1a2b1a8f6b4b4b0fd65dc3becb090aae'],
  ['bom-1.5.schema.json', 164_769, '067f7824b08653839ea050ae9e09ca48375eadc2652b0e2a299476e7db90335b'],
];

export function verifyCycloneDx15(sbom, schemaDirectory) {
  const schemas = cyclonedx15.map(([file, size, digest]) => {
    const bytes = readBoundedFile(join(schemaDirectory, file), size);
    assert.equal(sha256(bytes), digest, 'Unreviewed CycloneDX schema bytes: ' + file);
    return JSON.parse(bytes.toString('utf8'));
  });
  const require = createRequire(new URL('../packages/validation/package.json', import.meta.url));
  assert.equal(require('ajv/package.json').version, '8.20.0', 'Expected the reviewed Draft 7 compiler');
  const Ajv = require('ajv');
  // Draft 7 permits validating without its optional format vocabulary. This
  // procedure uses structural schema validation and the release bindings.
  const ajv = new Ajv({ strict: false, validateFormats: false });
  for (const schema of schemas) ajv.addSchema(schema);
  const validate = ajv.getSchema('http://cyclonedx.org/schema/bom-1.5.schema.json');
  assert.ok(validate, 'Missing the official CycloneDX 1.5 root schema');
  assert.ok(validate(sbom), ajv.errorsText(validate.errors));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, schemaDirectory, ...extra] = process.argv.slice(2);
  assert.ok(file && schemaDirectory && extra.length === 0,
    'Usage: node scripts/verify-runtime-sbom.mjs <runtime-sbom.cdx.json> <approved-schema-directory>');
  const sbom = JSON.parse(readBoundedFile(file, 1024 ** 2).toString('utf8'));
  verifyCycloneDx15(sbom, schemaDirectory);
  console.log('Runtime SBOM passes official CycloneDX 1.5 structural schema validation.');
}
