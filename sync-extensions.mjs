import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const check = args.includes('--check');
const sources = args.filter(arg => arg !== '--check');
if (sources.length !== 0 && sources.length !== 2) {
  throw new Error('Usage: node sync-extensions.mjs [--check] [semantic-source relations-source]');
}
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const ref = name => ({ type: { $ref: `#/definitions/${name}` } });
const map = values => ({ type: 'map', values });
const array = items => ({ type: 'array', items });
const text = { type: 'string' };
const count = { type: 'integer' };
const keyword = (name, declaration) => ({ ...declaration, altnames: { json: `$${name}` } });
const ids = Object.fromEntries(['core', 'base', 'extended', 'semantic-annotations', 'relations', 'validation']
  .map(name => [name, `https://json-structure.org/meta/${name}/v0/#`]));

function removeAbstractClosure(value) {
  if (!value || typeof value !== 'object') return;
  if (value.abstract === true) delete value.additionalProperties;
  for (const child of Object.values(value)) removeAbstractClosure(child);
}

function save(name, document, indent = 2) {
  removeAbstractClosure(document);
  const file = path.join(root, name, 'v0', 'index.json');
  const content = `${JSON.stringify(document, null, indent)}\n`.replace(/\n/g, '\r\n');
  if (check) {
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== content) {
      throw new Error(`Regeneration required: ${file}`);
    }
  } else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

const core = read(path.join(root, 'core', 'v0', 'index.json'));
const definitions = core.definitions;
const primitiveNames = definitions.OptionalPrimitiveType.properties.type.enum;
for (const name of ['int8', 'uint8', 'int16', 'uint16', 'any']) {
  if (!primitiveNames.includes(name)) primitiveNames.push(name);
  if (!definitions.OptionalType.properties.type.enum.includes(name)) {
    definitions.OptionalType.properties.type.enum.push(name);
  }
}
definitions.PrimitiveTypeName = { type: 'string', enum: [...primitiveNames] };
definitions.TypeName = { type: 'string', enum: [...definitions.OptionalType.properties.type.enum] };
definitions.Type.type = [
  { $ref: '#/definitions/TypeName' },
  { $ref: '#/definitions/TypeReference' },
  { $ref: '#/definitions/TypeUnion' }
];
definitions.TypeUnion.items = {
  type: [{ $ref: '#/definitions/PrimitiveTypeName' }, { $ref: '#/definitions/TypeReference' }]
};
definitions.OptionEntry = {
  type: 'object',
  properties: { key: { type: ['string', 'number', 'boolean', 'null'] }, description: text },
  required: ['key'],
  additionalProperties: false
};
const extendsType = { type: ['jsonpointer', { $ref: '#/definitions/TypeReferenceArray' }] };
definitions.TypeReferenceArray.items = { type: 'jsonpointer' };
definitions.AddInPointers = { type: 'set', items: { type: 'jsonpointer' } };
const common = definitions.NoType.properties;
Object.assign(common, {
  name: text,
  examples: array({ type: 'any' }),
  default: { type: 'any' },
  const: { type: 'any' },
  enum: array({ type: ['string', 'number', 'boolean', 'null'] }),
  options: array(ref('OptionEntry')),
  maxLength: count,
  precision: count,
  scale: count,
  contentEncoding: text,
  contentCompression: text,
  contentMediaType: text,
  uuidEncoding: { type: 'string', enum: ['rfc9562', 'base32hex'] },
  properties: map(ref('Property')),
  items: ref('Property'),
  values: ref('Property'),
  choices: map(ref('Property')),
  selector: text,
  tuple: array(text),
  propertyOrder: array(text),
  required: structuredClone(definitions.ObjectType.properties.required),
  abstract: { type: 'boolean' },
  extends: keyword('extends', extendsType),
  additionalProperties: { type: ['boolean', { $ref: '#/definitions/TypeReference' }] }
});
for (const name of ['ObjectType', 'TupleType', 'ChoiceType']) {
  definitions[name].properties.extends = keyword('extends', extendsType);
}
const imports = {
  import: keyword('import', { type: 'uri' }),
  importdefs: keyword('importdefs', { type: 'uri' })
};
definitions.ImportReference = {
  type: 'object',
  properties: imports,
  required: [['import'], ['importdefs']],
  additionalProperties: { $ref: '#/definitions/NamespaceValue' }
};
definitions.NamespaceValue = {
  type: [
    { $ref: '#/definitions/CompoundType' },
    { $ref: '#/definitions/Property' },
    { $ref: '#/definitions/Namespace' },
    { $ref: '#/definitions/ImportReference' }
  ]
};
definitions.Namespace = {
  type: 'object',
  properties: imports,
  additionalProperties: { $ref: '#/definitions/NamespaceValue' }
};
Object.assign(definitions.SchemaDocument.properties, {
  schema: keyword('schema', { type: 'uri' }),
  name: text,
  offers: keyword('offers', map({ type: ['jsonpointer', { $ref: '#/definitions/AddInPointers' }] })),
  uses: keyword('uses', { type: 'set', items: text })
});
definitions.SchemaDocument.required = ['schema', 'id', 'name'];
definitions.features ??= {};
definitions.features.ImportDocumentAddIn = {
  type: 'object',
  abstract: true,
  $extends: '#/definitions/SchemaDocument',
  properties: imports
};
core.$offers ??= {};
core.$offers.JSONStructureKeywordNames = '#/definitions/KeywordNamesAddIn';
core.$offers.JSONStructureImport = '#/definitions/features/ImportDocumentAddIn';
save('core', core, 4);

const baseFile = path.join(root, 'base', 'v0', 'index.json');
const old = fs.existsSync(baseFile)
  ? read(baseFile).definitions.extensionFeatures
  : read(path.join(root, 'extended', 'v0', 'index.json')).definitions.features;
const features = {};
function feature(name, properties, target = 'NoType') {
  features[name] = {
    type: 'object', abstract: true, $extends: `#/definitions/${target}`, properties
  };
  return `#/definitions/extensionFeatures/${name}`;
}
const altnames = feature('AlternateNamesAddIn', {
  altnames: map(text),
  descriptions: map(text),
  altenums: map(map(text))
});
const optionNames = feature('OptionNamesAddIn', { altnames: map(text) }, 'OptionEntry');
const units = feature('UnitsAddIn', {
  unit: text, ucumUnit: text, currency: text, symbol: text, symbols: map(text)
});
const numeric = structuredClone(old.NumberValidationAddIn.properties);
delete numeric.type;
for (const name of ['minimum', 'maximum', 'multipleOf']) {
  numeric[name] = { type: ['number', 'string'] };
}
const numberValidation = feature('NumberValidationAddIn', numeric);
const strings = structuredClone(old.StringValidationAddIn.properties);
delete strings.type;
delete strings.maxLength;
Object.assign(strings, { minGraphemes: count, maxGraphemes: count });
const stringValidation = feature('StringValidationAddIn', strings);
const formats = structuredClone(old.StringFormatAddIn.properties);
delete formats.type;
const stringFormats = feature('StringFormatAddIn', formats);
const arrays = structuredClone(old.ArrayValidationAddIn.properties);
delete arrays.type;
const arrayValidation = feature('ArrayValidationAddIn', arrays);
const objects = structuredClone(old.ObjectValidationAddIn.properties);
delete objects.type;
const objectValidation = feature('ObjectValidationAddIn', objects);
const fragment = ref('extensionFeatures/ConstraintFragment');
const compositionProperties = {
  allOf: array(fragment), anyOf: array(fragment), oneOf: array(fragment),
  not: fragment, if: fragment, then: fragment, else: fragment
};
const composition = feature('CompositionAddIn', compositionProperties);
features.ConstraintFragment = {
  type: 'object',
  properties: {
    ...common, ...numeric, ...strings, ...formats, ...arrays, ...objects,
    ...compositionProperties, type: ref('Type'),
    properties: map(fragment), items: fragment, values: fragment
  }
};
const base = {
  $schema: ids.core, $id: ids.base, $import: ids.core,
  $uses: ['JSONStructureImport', 'JSONStructureKeywordNames'],
  $offers: {
    JSONStructureAlternateNames: [altnames, optionNames],
    JSONStructureUnits: units,
    JSONStructureConditionalComposition: composition,
    JSONStructureValidation: [numberValidation, stringValidation, stringFormats, arrayValidation, objectValidation]
  },
  $root: '#/definitions/SchemaDocument',
  name: 'JSONStructureBase',
  definitions: { extensionFeatures: features }
};
save('base', base);

const semantic = read(sources[0] ?? path.join(root, '..', 'semantic-annotations', 'semantic-annotations-v0.json'));
const relations = read(sources[1] ?? path.join(root, '..', 'relations', 'relations-v0.json'));
const extended = {
  $schema: ids.base, $id: ids.extended, $import: ids.base,
  $uses: ['JSONStructureImport', 'JSONStructureUnits', 'JSONStructureValidation', 'JSONStructureConditionalComposition'],
  $offers: {},
  $root: '#/definitions/SchemaDocument',
  name: 'JSONStructureExtended',
  definitions: {}
};
function incorporate(source, namespace) {
  const local = new Set(Object.keys(source.definitions));
  function pointer(value) {
    if (typeof value !== 'string' || !value.startsWith('#/definitions/')) return value;
    const name = value.slice('#/definitions/'.length).split('/')[0];
    return local.has(name) ? value.replace('#/definitions/', `#/definitions/${namespace}/`) : value;
  }
  function rewrite(value) {
    if (Array.isArray(value)) return value.map(rewrite);
    if (!value || typeof value !== 'object') return value;
    const result = {};
    for (const [key, child] of Object.entries(value)) {
      // Relocate owned definitions, never the imported Core target types.
      result[key] = key === '$ref' ? pointer(child)
        : key === '$extends' ? (Array.isArray(child) ? child.map(pointer) : pointer(child))
          : rewrite(child);
    }
    return result;
  }
  extended.definitions[namespace] = rewrite(source.definitions);
  for (const [name, selected] of Object.entries(source.$offers)) {
    if (name in extended.$offers) throw new Error(`Conflicting feature: ${name}`);
    extended.$offers[name] = Array.isArray(selected) ? selected.map(pointer) : pointer(selected);
  }
}
incorporate(semantic, 'semanticAnnotations');
incorporate(relations, 'relationsExtension');
save('extended', extended);
for (const [name, profileName] of [
  ['semantic-annotations', 'JSONStructureSemanticAnnotations'],
  ['relations', 'JSONStructureRelations'],
  ['validation', 'JSONStructureValidation']
]) {
  save(name, {
    $schema: ids.extended, $id: ids[name], $import: ids.extended,
    $uses: ['JSONStructureImport', ...(name === 'validation'
      ? ['JSONStructureValidation', 'JSONStructureUnits', 'JSONStructureConditionalComposition']
        .flatMap(feature => base.$offers[feature]) : [])],
    $root: '#/definitions/SchemaDocument', name: profileName,
    ...(name === 'validation' ? {} : {
      definitions: Object.fromEntries(Object.keys(name === 'relations' ? relations.definitions : semantic.definitions)
        .map(namespace => [namespace, {
          $importdefs: `${ids.extended}/definitions/${name === 'relations' ? 'relationsExtension' : 'semanticAnnotations'}/${namespace}`
        }]))
    })
  });
}
console.log(check ? 'Profiles match their sources.' : 'Profiles regenerated.');
