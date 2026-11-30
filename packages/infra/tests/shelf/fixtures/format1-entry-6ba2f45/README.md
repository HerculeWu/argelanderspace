A format 1 Shelf entry exactly as the code of commit 6ba2f45 (the baseline before sci-skills-alignment ticket 07) wrote it:
`createShelfStore().put()` of that build (its `packages/infra/dist`), with an old-format `argumentGraph` (the bytes of
`argument-graph.json` below), the note `a note` and no Docs. The directory below is `entries/` of that Shelf; every file
is the raw output of that writer (`entry.json` is multi-line JSON with the `authors` array spread over lines, which a formatter
would collapse). `biome.json` keeps `packages/infra/tests/shelf/fixtures` out of formatting for that reason.
Do not regenerate it with a newer build, and do not run a formatter over it: the point is that it is the older build's bytes.
