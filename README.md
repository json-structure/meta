# JSON Structure Meta-Schema Documents

`extended/v0` offers Alternate Names, Units, Import, Conditional Composition,
Validation, Semantic Annotations, and Relations together. This profile tracks
the published drafts and does not offer the separate Bindings proposal.

`base/v0` contains shared Core-targeted feature definitions. Extended imports
Base and contains generated Semantic Annotations and Relations contributions.
The specialized profiles import Extended without redefining its offers.
This avoids an Extended-to-Semantic-to-Extended import cycle and duplicate Core
type models.

Core declares keyword properties using logical identifiers. For example,
`required` refers to `schema` while `altnames.json` gives the JSON key
`$schema`. Core and Base select `JSONStructureKeywordNames`, a bootstrap
that permits only `altnames.json` on property declarations. Consumers that
need other purposes select the full Alternate Names feature instead.

Validation's specialized profile retains default Validation, Units, and
Conditional Composition contributions through local add-in pointers;
Extended only advertises them for explicit selection.
The other specialized profiles retain their original definition namespaces as
imports of the generated definitions, without duplicating feature offers.

Regenerate after updating the sibling specification repositories:

```powershell
node .\sync-extensions.mjs
node .\sync-extensions.mjs --check
```

The optional positional arguments select the Semantic Annotations and Relations
source JSON files. Generated profiles are not edited independently.

The Core profile accepts an empty object as the open-enumeration marker in
`enum`. It does not define an `options` keyword.

The Core shape corrections are prerequisites for composition: pointer-valued
offers and inheritance, primitive union members, schema-root fields, and abstract
openness. Profile validation checks shapes; semantic applicability, imported
identity, and cross-member rules remain processor responsibilities.

Run the focused profile tests with a built TypeScript SDK:

```powershell
$env:JSON_STRUCTURE_SDK_MODULE = 'C:\git\json-structure\sdk\typescript\dist\index.js'
node --test .\tests\profiles.test.mjs
```

The tests assemble advertised contributions and check metadata shapes with the
SDK. They do not certify semantic execution or native SDK support for the
nullable-facet rules or open-enumeration instance behavior.
