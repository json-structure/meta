# JSON Structure Meta-Schema Documents

JSON Structure Meta-Schema Documents

The Core meta-schema describes its own JSON keywords. For example, it declares
the property `schema` with `"altnames": {"json": "$schema"}` and lists `schema`
in `required`. A JSON document still uses `$schema`.

Core offers and selects `JSONStructureKeywordNames` for this bootstrap. It
permits only the `json` purpose on property declarations. A schema that needs
other purposes selects `JSONStructureAlternateNames` from a profile that offers
it, instead of selecting the bootstrap feature.
