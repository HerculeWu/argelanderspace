# sci-skills scripts as test fixtures

Byte-for-byte copies of three upstream files, laid out with the same relative paths (`library.mjs` imports
`../../build-paper-argument/scripts/json-schema.mjs` and reads `../../build-paper-argument/schema/argument.schema.json`),
so `node build-argument-library/scripts/library.mjs check <paper folder>` runs here as it does upstream.

Source: <https://github.com/HerculeWu/sci-skills>, commit `46f4b764d11210612d61f95de9a911a776d15efb` (plugin 0.1.1).
License: CC BY-NC-SA 4.0 (upstream `LICENSE`); test fixtures only, never shipped.

| File | Upstream path | SHA-256 |
|---|---|---|
| `build-argument-library/scripts/library.mjs` | `skills/build-argument-library/scripts/library.mjs` | `30695f6dd857fcc5795772193dc75631a07ad948c0640033537cc616a57cb8f3` |
| `build-paper-argument/scripts/json-schema.mjs` | `skills/build-paper-argument/scripts/json-schema.mjs` | `8f374cc9e8e80da9b52c2b7646a5784a9dd0a9ac969080ca78d86cd5dc9ad716` |
| `build-paper-argument/schema/argument.schema.json` | `skills/build-paper-argument/schema/argument.schema.json` | `36e68e11ebf8cb2bfdaf7abe859a0051a655b0855d3ef9c38bb3e4192e3e97a6` |

The ticket-02 bundle of sci-skills will supersede these; until then the tests do not read `~/.claude`.
