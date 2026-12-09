import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const profiles = fs.readdirSync(root).flatMap(name => {
  const file = new URL(`${name}/v0/index.json`, root);
  return fs.existsSync(file) ? [JSON.parse(fs.readFileSync(file, 'utf8'))] : [];
});
const core = profiles.find(profile => profile.$id === profile.$schema);

test('keyword declarations use identifiers without changing their JSON keys', () => {
  const aliases = new Set();
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    const names = new Set();
    for (const [name, property] of Object.entries(node.properties ?? {})) {
      assert.match(name, /^[A-Za-z_][A-Za-z0-9_]*$/);
      const json = property.altnames?.json ?? name;
      assert.ok(!names.has(json), `Duplicate JSON key ${json}`);
      names.add(json);
      if (json.startsWith('$')) aliases.add(json);
    }
    if (Array.isArray(node.required)) {
      for (const name of node.required.flat()) assert.ok(!name.startsWith('$'), name);
    }
    Object.values(node).forEach(visit);
  }
  for (const profile of profiles) visit(profile.definitions);
  for (const key of ['$schema', '$id', '$root', '$offers', '$uses', '$ref',
    '$extends', '$import', '$importdefs']) assert.ok(aliases.has(key), key);
  const { properties, required } = core.definitions.SchemaDocument;
  assert.ok(required.includes('schema'));
  for (const name of required) assert.ok((properties[name].altnames?.json ?? name) in core);
  assert.equal(core.definitions.TypeReference.properties.ref.altnames.json, '$ref');
});

test('Core selects a JSON-only bootstrap that resolves without importing Extended', () => {
  const feature = 'JSONStructureKeywordNames';
  assert.ok(core.$uses.includes(feature));
  const resolve = p => p.slice(2).split('/').reduce((n, k) => n[k], core);
  const addIn = resolve(core.$offers[feature]);
  assert.equal(resolve(addIn.$extends), core.definitions.Property);
  const mapping = addIn.properties.altnames;
  assert.deepEqual(Object.keys(mapping.properties), ['json']);
  assert.equal(mapping.properties.json.type, 'string');
  assert.deepEqual(mapping.required, ['json']);
  assert.equal(mapping.additionalProperties, false);
  assert.equal(core.$import, undefined);
});
