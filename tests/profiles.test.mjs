import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(directory);
const require = createRequire(import.meta.url);
const sdkFile = process.env.JSON_STRUCTURE_SDK_MODULE
  ?? path.join(root, '..', 'sdk', 'typescript', 'dist', 'index.js');
const { InstanceValidator, SchemaValidator } = require(sdkFile);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const profile = name => read(path.join(root, name, 'v0', 'index.json'));
const fixture = read(path.join(directory, 'all-features.struct.json'));
const clone = value => structuredClone(value);
const pointer = (document, value) => value.slice(2).split('/')
  .reduce((node, key) => node?.[key.replace(/~1/g, '/').replace(/~0/g, '~')], document);
const names = ['core', 'base', 'extended', 'semantic-annotations', 'relations', 'validation'];
const byId = new Map(names.map(name => { const doc = profile(name); return [doc.$id, doc]; }));

function mergeNamespaces(base, additions) {
  for (const [name, value] of Object.entries(additions)) {
    if (base[name] && !base[name].type && !value.type) mergeNamespaces(base[name], value);
    else base[name] = clone(value);
  }
}
function assemble(document) {
  const result = document.$import ? assemble(byId.get(document.$import)) : { definitions: {}, $offers: {} };
  const additions = {};
  for (const [name, value] of Object.entries(document.definitions ?? {})) {
    if (value.$importdefs) {
      const index = value.$importdefs.indexOf('#');
      const source = byId.get(value.$importdefs.slice(0, index + 1));
      assert.ok(source, value.$importdefs);
      additions[name] = pointer(source, value.$importdefs.slice(index));
      assert.ok(additions[name], value.$importdefs);
    } else additions[name] = value;
  }
  mergeNamespaces(result.definitions, additions);
  for (const [name, values] of Object.entries(document.$offers ?? {})) {
    assert.equal(name in result.$offers, false, `Conflicting offer ${name}`);
    result.$offers[name] = clone(values);
  }
  return {
    ...result, $id: document.$id, $root: document.$root,
    defaults: [...(result.defaults ?? []), ...(document.$uses ?? []).filter(value => value.startsWith('#/'))]
  };
}
function walk(value, visit) {
  if (!value || typeof value !== 'object') return;
  visit(value);
  Object.values(value).forEach(child => walk(child, visit));
}
function effective(uses, document = profile('extended')) {
  assert.equal(new Set(uses).size, uses.length, 'Duplicate selection');
  const result = assemble(document);
  const defaults = new Set(result.defaults);
  uses = [...new Set([...uses, ...Object.entries(result.$offers)
    .filter(([, selected]) => (Array.isArray(selected) ? selected : [selected]).every(value => defaults.has(value)))
    .map(([name]) => name)])];
  const keywords = new Map();
  const coreKeywords = new Set(Object.entries(profile('core').definitions)
    .filter(([name]) => name !== 'features' && name !== 'KeywordNamesAddIn')
    .flatMap(([, definition]) => Object.entries(definition.properties ?? {})
      .map(([name, property]) => property.altnames?.json ?? name)));
  for (const [name, pointers] of Object.entries(result.$offers)) {
    for (const selected of Array.isArray(pointers) ? pointers : [pointers]) {
      const contribution = pointer(result, selected);
      assert.ok(contribution, selected);
      for (const [logical, property] of Object.entries(contribution.properties)) {
        const key = property.altnames?.json ?? logical;
        if (coreKeywords.has(key) && !key.startsWith('$import')) continue;
        if (!keywords.has(key)) keywords.set(key, new Set());
        keywords.get(key).add(name);
      }
    }
  }
  for (const name of uses) {
    assert.ok(name in result.$offers, `Unknown feature ${name}`);
    const selections = result.$offers[name];
    for (const selected of Array.isArray(selections) ? selections : [selections]) {
      const addition = pointer(result, selected);
      for (const base of Array.isArray(addition.$extends) ? addition.$extends : [addition.$extends]) {
        const target = pointer(result, base);
        assert.ok(target?.properties, `Unresolved target ${base}`);
        Object.assign(target.properties, clone(addition.properties));
      }
    }
  }
  function flatten(definition, parents = new Set()) {
    if (!definition.$extends) return definition;
    assert.equal(parents.has(definition), false, 'Inheritance cycle');
    const seen = new Set(parents).add(definition);
    const properties = {};
    const required = new Set();
    for (const base of Array.isArray(definition.$extends) ? definition.$extends : [definition.$extends]) {
      const parent = flatten(pointer(result, base), seen);
      Object.assign(properties, parent.properties);
      (parent.required ?? []).forEach(name => required.add(name));
    }
    Object.assign(properties, definition.properties);
    (definition.required ?? []).forEach(name => required.add(name));
    const copy = { ...definition, properties };
    if (required.size) copy.required = [...required];
    delete copy.$extends;
    return copy;
  }
  walk(result.definitions, node => {
    if (typeof node.$extends === 'string' || Array.isArray(node.$extends)) {
      Object.assign(node, flatten(node));
      delete node.$extends;
    }
  });
  // The SDK validates literal JSON keys. Bind property and required names on
  // the assembled copy, not on the input instance or the published profile.
  walk(result.definitions, node => {
    if (node.type !== 'object' && node.type !== 'tuple') return;
    const properties = Object.entries(node.properties ?? {});
    if (!properties.some(([, p]) => p.altnames?.json)) return;
    const wire = name => node.properties[name]?.altnames?.json ?? name;
    if (node.required) node.required = node.required.map(n => Array.isArray(n) ? n.map(wire) : wire(n));
    const bound = Object.fromEntries(properties.map(([name, p]) => [wire(name), p]));
    assert.equal(Object.keys(bound).length, properties.length, 'Duplicate JSON property name');
    node.properties = bound;
  });
  result.$uses = uses;
  function validate(schema) {
    function inspect(node) {
      if (Array.isArray(node)) { node.forEach(inspect); return; }
      if (!node || typeof node !== 'object') return;
      const typed = typeof node.type === 'string' || Array.isArray(node.type)
        || typeof node.type?.$ref === 'string';
      if (node === schema || typed) {
        for (const key of Object.keys(node)) {
          if (keywords.has(key)) {
            assert.ok([...keywords.get(key)].some(name => uses.includes(name)), `Inactive keyword ${key}`);
          }
        }
      }
      if (typeof node.kind === 'string' && 'reference' in node && 'descriptions' in node) {
        assert.ok(uses.includes('JSONStructureAlternateNames'), 'Inactive concept descriptions');
      }
      for (const [key, value] of Object.entries(node)) {
        if ((node === schema || typed) && ['default', 'const', 'enum', 'examples'].includes(key)) continue;
        inspect(value);
      }
    }
    inspect(schema);
    return new InstanceValidator({ extended: true }).validate(schema, result);
  }
  return { result, validate };
}

test('profiles have an acyclic dependency graph and no abstract closure', () => {
  function visit(document, trail = new Set()) {
    assert.equal(trail.has(document.$id), false, `Cycle at ${document.$id}`);
    const next = new Set(trail).add(document.$id);
    for (const uri of [document.$schema, document.$import].filter(Boolean)) {
      if (uri === document.$id && document.$id === profile('core').$id) continue;
      assert.ok(byId.has(uri), uri);
      visit(byId.get(uri), next);
    }
  }
  for (const document of byId.values()) {
    visit(document);
    walk(document.definitions, node => {
      if (node.abstract === true) assert.equal('additionalProperties' in node, false);
    });
  }
  const assembled = assemble(profile('extended'));
  for (const [name, selected] of Object.entries(assembled.$offers)) {
    for (const value of Array.isArray(selected) ? selected : [selected]) {
      const addin = pointer(assembled, value);
      for (const target of Array.isArray(addin.$extends) ? addin.$extends : [addin.$extends]) {
        assert.ok(pointer(profile('core'), target), `${name} has a disconnected target ${target}`);
      }
    }
  }
});

test('all seven features validate one imported, relational, localized schema', () => {
  const before = JSON.stringify(byId.get(fixture.$schema));
  const original = JSON.stringify(fixture);
  const { validate, result: model } = effective(fixture.$uses);
  const result = validate(fixture);
  const detail = result.isValid ? result.errors : new InstanceValidator({ extended: true })
    .validate(fixture.definitions.Reading, { ...model, $root: '#/definitions/ObjectType' }).errors;
  assert.equal(result.isValid, true, JSON.stringify(detail));
  const imported = read(path.join(directory, 'imported-types.struct.json'));
  const syntax = new SchemaValidator({ allowImport: true, externalSchemas: new Map([[imported.$id, imported]]) })
    .validate(clone(fixture));
  assert.equal(syntax.isValid, true, JSON.stringify(syntax.errors));
  assert.equal(JSON.stringify(byId.get(fixture.$schema)), before);
  assert.equal(JSON.stringify(fixture), original);
});

test('nullable facets fit the proposed metadata shape and Validation retains its default', () => {
  const nullable = clone(fixture);
  nullable.definitions.Reading.properties.temperature.type = ['double', 'null'];
  assert.equal(effective(fixture.$uses).validate(nullable).isValid, true);
  const defaultValidation = {
    $schema: profile('validation').$id, $id: 'https://example.org/default-validation',
    name: 'DefaultValidation', type: 'string', minLength: 2
  };
  assert.equal(effective([], profile('validation')).validate(defaultValidation).isValid, true);
  const semantic = assemble(profile('semantic-annotations'));
  assert.ok(semantic.definitions.annotations.Concept);
  assert.deepEqual(semantic.definitions.annotations.Concept,
    semantic.definitions.semanticAnnotations.annotations.Concept);
  const relations = assemble(profile('relations'));
  assert.ok(relations.definitions.relations);
  assert.deepEqual(relations.definitions.relations, relations.definitions.relationsExtension.relations);
});

test('enum accepts the empty open marker, not an arbitrary object or options keyword', () => {
  const core = profile('core');
  const { validate } = effective([], core);
  const doc = {
    $schema: core.$id, $id: 'https://example.org/status', name: 'Status',
    type: 'string', enum: ['idle', {}]
  };
  const valid = validate(doc);
  assert.equal(valid.isValid, true, JSON.stringify(valid.errors));
  assert.equal(validate({ ...doc, enum: ['idle', { key: 'busy' }] }).isValid, false);
  assert.equal(validate({ ...doc, options: [{ key: 'busy' }] }).isValid, false);
});

test('keyword bootstrap validates wire names and only the JSON purpose', () => {
  const core = profile('core');
  const uses = ['JSONStructureKeywordNames'];
  const { validate } = effective(uses, core);
  const doc = {
    $schema: core.$id, $id: 'https://example.org/tagged', name: 'Tagged',
    $uses: uses, type: 'object',
    properties: { tag: { type: 'string', altnames: { json: '$type' } } }
  };
  const valid = validate(doc);
  assert.equal(valid.isValid, true, JSON.stringify(valid.errors));
  const { $id: id, ...rest } = doc;
  assert.equal(validate({ ...rest, id }).isValid, false);
  const extra = clone(doc);
  extra.properties.tag.altnames['lang:en'] = 'Tag';
  assert.equal(validate(extra).isValid, false);
  assert.throws(() => effective([], core).validate(doc), /Inactive keyword altnames/);
});

test('published profiles do not offer the separate Bindings proposal', () => {
  for (const name of ['construct', 'match', 'map']) {
    const fixture = read(path.join(directory, `binding-${name}.struct.json`));
    assert.throws(() => effective(fixture.$uses, profile('relations')), /Unknown feature JSONStructureBindings/);
  }
});

test('Import and localized concepts require selection, while literal data does not', () => {
  const schema = {
    $schema: fixture.$schema, $id: 'https://example.org/selection', name: 'Selection',
    type: 'object', properties: {}
  };
  const imported = { ...schema, $import: 'https://example.org/types' };
  assert.throws(() => effective([]).validate(imported), /Inactive keyword \$import/);
  const selected = effective(['JSONStructureImport']);
  const rootImport = selected.validate(imported);
  assert.equal(rootImport.isValid, true, JSON.stringify(rootImport.errors));
  const namespaceImport = selected.validate({
    ...schema, definitions: { $import: 'https://example.org/types' }
  });
  assert.equal(namespaceImport.isValid, true, JSON.stringify(namespaceImport.errors));
  assert.equal(selected.validate({
    ...schema, definitions: { Invalid: 'not a declaration' }
  }).isValid, false);
  const concept = { kind: 'skos', reference: 'urn:example:term', descriptions: { 'lang:en': 'Term' } };
  assert.throws(() => effective(['JSONStructureSemanticAnnotations'])
    .validate({ ...schema, concepts: [concept] }), /Inactive concept descriptions/);
  assert.equal(effective([]).validate({
    ...schema, default: { type: 'object', concepts: [concept] }
  }).isValid, true);
  assert.equal(effective([], profile('validation')).validate({
    ...schema, allOf: [{ type: 'object' }],
    properties: { value: { type: 'double', ucumUnit: 'm/s', minimum: 0 } }
  }).isValid, true);
});

test('inactive, duplicate, and unknown features are rejected', () => {
  assert.throws(() => effective([...fixture.$uses, fixture.$uses[0]]), /Duplicate selection/);
  assert.throws(() => effective([...fixture.$uses, 'MissingFeature']), /Unknown feature/);
  assert.throws(() => effective(fixture.$uses.filter(name => name !== 'JSONStructureSemanticAnnotations')).validate(fixture), /Inactive keyword/);
});

test('concept reference shape and built-in URI syntax are enforced', () => {
  for (const reference of [{ $ref: '#/definitions/Parent' }, 'relative-name']) {
    const value = clone(fixture);
    value.definitions.Reading.properties.temperature.concepts[0].reference = reference;
    assert.equal(effective(fixture.$uses).validate(value).isValid, false);
  }
  const value = clone(fixture);
  const concept = value.definitions.Reading.properties.temperature.concepts[0];
  concept.kind = 'external-model';
  concept.reference = 'model-local-token';
  assert.equal(effective(fixture.$uses).validate(value).isValid, true);
});

test('repeated frame and tensor entries keep their own closed metadata shapes', () => {
  const { result } = effective(fixture.$uses);
  const validator = new InstanceValidator({ extended: true });
  result.$root = '#/definitions/semanticAnnotations/annotations/FrameReference';
  for (const role of ['i', 'j', 'k']) {
    const entry = {
      reference: 'http://www.opengis.net/def/crs/EPSG/0/4978',
      kind: 'epsg', description: role,
      concepts: [{ reference: role, kind: 'crystal-index-role' }]
    };
    const check = validator.validate(entry, result);
    assert.equal(check.isValid, true, JSON.stringify(check.errors));
  }
  result.$root = '#/definitions/semanticAnnotations/annotations/TensorComponent';
  const component = { index: [0, 1], property: 'xy', description: 'Shear component.' };
  assert.equal(validator.validate(component, result).isValid, true);
  assert.equal(validator.validate({ ...component, unexpected: true }, result).isValid, false);
});
