# Verbatim assets from sci-skills

These files are copied byte for byte from the upstream plugin <https://github.com/HerculeWu/sci-skills>
at commit `46f4b764d11210612d61f95de9a911a776d15efb` (`46f4b76`, plugin version 0.1.1 in its `plugin.json`). Do not edit them here:
the schema is the single source of the argument file format (ADR 0017), and other projects copy it verbatim too.
To take a newer upstream version, run `node scripts/sci-skills-sync.mjs --from <upstream checkout> --commit <sha>` (it
replaces these files and the bundled copy), then update the commit and the hashes below and in
`tests/sci-skills-assets.test.ts`, and bump `argument.schema.json`'s `version` consumers if upstream did.

| File here | Upstream path | SHA-256 |
|---|---|---|
| `argument.schema.json` | `skills/build-paper-argument/schema/argument.schema.json` | `36e68e11ebf8cb2bfdaf7abe859a0051a655b0855d3ef9c38bb3e4192e3e97a6` |
| `json-schema.mjs` | `skills/build-paper-argument/scripts/json-schema.mjs` | `8f374cc9e8e80da9b52c2b7646a5784a9dd0a9ac969080ca78d86cd5dc9ad716` |

`json-schema.d.mts` is ours (types for the `.mjs`), not upstream.

`json-schema.mjs` is the validator upstream's own `library.mjs check` uses for `argument.json`, so a file this
package accepts is a file `check` accepts at the schema step. The rules a JSON Schema cannot state (unique ids, edges
naming cards, cycles, ...) are upstream's `README.md` of the schema directory; the workbench does not enforce them on
write (contracts, "与 sci-skills 对齐" 第一款).

License: sci-skills is CC BY-NC-SA 4.0 (its `LICENSE`, shipped as `sci-skills/LICENSE` in the repository); the workbench
is MIT. These two verbatim copies are imported by the rest of `@argelanderspace/contracts`, so they are bundled into the
build outputs of the web package and of the `argelanderspace` app (`dist/bin.js`) -- they do NOT stay inside this package.
Since ticket 02 of `.scratch/sci-skills-alignment` the declaration is in place: `NOTICE.md` at the repository root says
which paths are not MIT, `packages/app/package.json` declares `MIT AND CC-BY-NC-SA-4.0`, and the license text and source
travel in `THIRD_PARTY_LICENSES.md` and `dist/THIRD-PARTY-BUNDLED-NOTICES.txt`. The same two files are also part of the
pinned copy `sci-skills/` that ships with the application; `tests/sci-skills-bundled.test.ts` holds this folder to that
copy, and `node scripts/sci-skills-sync.mjs --from <upstream checkout> --commit <sha>` takes a newer commit into both.
