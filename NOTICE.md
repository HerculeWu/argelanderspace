# Notice: files that are not under the MIT license

ArgelanderSpace is MIT-licensed (see `LICENSE`), **except** the files below, which are copies of
[sci-skills](https://github.com/HerculeWu/sci-skills) and stay under their own license,
[Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-nc-sa/4.0/)
(CC BY-NC-SA 4.0; full text in `sci-skills/LICENSE`).

- Source: <https://github.com/HerculeWu/sci-skills>, commit `46f4b764d11210612d61f95de9a911a776d15efb`
  (`sci-skills/PINNED.json` records the commit and the SHA-256 of every file; a test holds the copy to it).
- Copied byte for byte, never edited here; the one change is a name: upstream's `AGENTS.md` is stored as `sci-skills/UPSTREAM-AGENTS.md`, content unchanged, so no agent loads it as instructions. Changes belong upstream; `scripts/sci-skills-sync.mjs` takes a newer commit.

Where they are:

| Path in the repository | What it is |
|---|---|
| `sci-skills/` (all of it) | The research skills the Copilot reads, with their scripts, schemas, glossary and viewer. Shipped as `dist/sci-skills/` in the npm package and as `sci-skills/` in the desktop package's resource folder. |
| `packages/contracts/src/sci-skills/argument.schema.json`, `json-schema.mjs` | The shared argument schema and its validator. Imported by the rest of the code, so they are also inside `dist/bin.js` and the web bundle of the npm and desktop packages. |
| `packages/core/tests/fixtures/sci-skills-46f4b76/` | Three upstream files used as test fixtures. Never shipped. |

The `argelanderspace` package therefore declares `MIT AND CC-BY-NC-SA-4.0`: the MIT part is the workbench, the
CC BY-NC-SA part is the files above and what is built from them. The NonCommercial and ShareAlike conditions apply to
those files (and to adaptations of them), not to the rest of the workbench's source; a use that must stay clear of the
NonCommercial condition has to leave those files out. This note states how the repository is organised; it is not
legal advice.
