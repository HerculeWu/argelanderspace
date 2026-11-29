# Web product and interface design

ArgelanderSpace Web is a dense, independently operable research workbench. Preserve the Library, graph, Reader, Plan, and Writer context instead of turning a task into an isolated card page. Let scientific content and the user's current task lead; use spacing, typography, and disclosure before adding decoration or shrinking readable text.

## Existing system

- Extend `argelander.css` semantic tokens and `argelander/theme.ts`; dark/light, accent, and compact/regular/comfy density are one system.
- Put user-facing copy in the existing `zh-CN.json` and `en.json` catalogs. Keep user data and server details verbatim.
- Common spacing is 4/8/12/16/24 px. Controls use 30/32/36 px across compact/regular/comfy density, 16 px icons, 5 px control radii, 7 px groups, and 11 px dialogs. These are reasoned defaults, not a ban on other values.
- Use one filled primary action per local task area by default. Danger communicates irreversible risk; it is not a second primary hierarchy.
- A visible `:focus-visible` outline, an accessible name, and non-color state copy are baseline behavior.
- For the UI-does-not-teach and icon-first rules, follow the authoritative [frontend interaction guidance](../../docs/engineering.md#前端交互规范); essential risk, failure, and recovery copy still belongs in the interface.
- The in-app tutorial layer (`src/tutorial/`) is the one stated exception to UI-does-not-teach, and only for its own cards ([ADR 0012](../../docs/adr/0012-in-app-tutorial-in-its-own-project.md)). It sits on top of the product without changing it: it reuses the shared `Dialog`, `ActionButton`, `InlineMessage` and `Tooltip`, places its card with the same `@floating-ui/dom` setup as `Tooltip` (no shared wrapper yet), anchors on ordinary product `data-ui` identifiers (a product modal is recognized by `dialog-overlay`), and never puts teaching copy into product UI. Its entry points (welcome page, Settings) are ordinary product controls. Its anchoring contract is in [architecture](../../docs/architecture.md)「教程层」.

## Preserve unaffected appearance and behavior

For a targeted UI refinement, unreported aspects are a preservation baseline, not an invitation to redesign. Tie each visible change to the reported problem and identify its affected controls; a rule that applies across the application does not authorize indiscriminately restyling every control. Preserve unrelated layout, typography, colors, spacing, control geometry, density behavior, and established interactions. If a fix requires changing these, present that impact for renewed approval rather than hiding it inside a shared-style migration.

Icon stroke compensation for different button/icon sizes must preserve the existing whole-page browser zoom behavior. Do not add zoom/DPR-dependent correction or suppress normal page magnification. Compare both the intended improvement and representative unaffected controls against the pre-change application in a real browser; restoring a regression is part of the fix, not optional polish.

## UI consensus and prototype gate

For changes involving UI, the prototype is part of the design consensus, not an optional illustration after the spec is approved. Before production implementation, present a runnable prototype for user review; textual agreement alone does not complete the UI design gate.

The local feature spec must include the prototype's location, the interactions and states under review, its simulation/verification limits, and the user's review outcome. Keep pending review explicit. Once approved, the prototype and recorded decisions become design evidence for implementation; subsequent material deviations require renewed agreement. Prototype approval, implementation authorization, and final real-application acceptance are separate gates.

Keep prototype artifacts and discussion in the local tracker. Use isolated or in-memory state, protect real user data, and distinguish prototype controls from product UI. A prototype is not production code or proof of backend/SDK correctness; publishing, committing, or deleting its artifacts still requires the relevant authorization.

## Shared UI interface

Import reusable controls from `src/ui/index.ts`. This is the public entry; feature code does not import another feature's generic shell.

### `Dialog`

`Dialog` owns the accessible title/description relationship, modal role, document-level focus containment and return, Escape/backdrop close, and close protection while `busy`. Confirmation dialogs pass a safe `initialFocusRef`. When submission disables every control, focus stays on the dialog itself and returns to the safe action when the request settles. The regular width is 480 px with a 32 px viewport margin, internal body scrolling, and a footer that remains reachable. Plan passes 440 px to preserve its established compact form intent.

A confirmation may open as a second `Dialog` over another one (the Shelf's delete confirmation over the Shelf dialog, shelf ticket 05): only the newest open dialog handles Escape, Tab and focus containment, and when it closes the focus returns into the dialog beneath, which takes them over again. Prefer switching a dialog's own content for a step of the same task (the Shelf's replacement card); stack only a small confirmation that the approved design puts on top.

A destructive operation must name the object and state its scope and irreversibility before the action. While submitting, disable repeated submission and every dismissal path; after a rejected request, keep the dialog open so the user can retry or cancel.

### Actions and explanations

- `Button` owns variant and busy/disabled semantics. Use `danger` only for destructive actions.
- `ActionButton` is the public shared action interface when code chooses between `mode="text"` and `mode="icon"`. Text mode renders only its supplied text; icon mode renders only an icon, with a text accessible name and shared custom tooltip. Supply localized `label`/`tooltip` strings from the existing locale JSON; a missing or rejected configured icon becomes a visible text button rather than an empty or misleading control. For an existing control with its own established appearance, pass `unstyled` to preserve its local height, borders, background and typography instead of layering `.btn.ui-button`; the shared accessible name, tooltip, disabled and busy behavior still apply. A tooltip wrapper around a flex item or absolutely positioned action must preserve the original layout and positioning. The PDF annotation destination is a deliberate mixed icon + page-number control (not an `ActionButton` mode); its kind icon comes from the same restricted resource parser.
- Icon-mode resources come only from `src/ui/icons.json`, a single language-neutral map **keyed by each control's `data-ui`** so a user can find the exact SVG. If one identifier represents state-dependent icons, its value is a map from the code's `iconName` variant to SVG strings; a single-icon action's value is an SVG string. This deliberate duplication makes each action directly editable. Resource data contains no action or presentation mode and is rendered only after `icon-resource.tsx` parses the restricted inline SVG subset (fixed 24×24 viewBox; basic path/shape elements and allowlisted presentation/geometry attributes). Scripts, event attributes, styles, external references, XML declarations/entities, and unsupported SVG content are rejected. Do not put arbitrary HTML/SVG into the DOM or bypass this parser.
- `Tooltip` shows on pointer entry or keyboard focus, and dismisses on activation, pointer exit, blur or Escape. Only one tooltip is visible at a time, including when the pointer hovers one button while keyboard focus moves to another. A pointer click must not leave its focused button's tooltip showing beside the next hovered control; re-entry or a fresh keyboard focus may show it again. It is a `popover="manual"` element in the top layer, so no ancestor `overflow` or `z-index` clips or covers it, and `@floating-ui/dom` places it: below its control by default, flipped above when it does not fit, shifted to stay inside the window, and following scroll and resize. There is no alignment option; callers never reposition `.ui-tooltip`; only its width and wrapping may be adjusted (never wider than the window), as `.mail-search` does for its long hint. A control that cannot wrap in `Tooltip` (the `<summary>` of a `<details>`) renders `TooltipBubble` itself with the same lifecycle.
- `IconButton` remains available for gradual migration of existing callers; it always receives a text `label`, combines the accessible name with the shared custom `Tooltip`, and does not rely on native `title` alone.
- `InlineMessage` combines icon, text, and semantic tone. Use warning for a risk or recoverable busy state, danger for a failed operation, and preserve useful server detail beneath a localized heading.
- `Badge` supplies compact, non-interactive status labels. Its `neutral` and `accent` tones are supplemental: the visible text must carry the state without relying on color.
- `Select` is the only dropdown: no product code uses a native `<select>`. A `combobox` button (`data-ui` on its wrapper, `aria-label` required) opens a `role="listbox"` that is a `popover="manual"` element in the top layer, placed with the same `@floating-ui/dom` setup as `Tooltip` (below by default, flipped above, shifted inside the window, height capped at 320px and to the room left, width at least the trigger's and at most 420px; when the trigger is wider than 420px the list is as wide as the trigger). Keys: Up/Down, Home/End, type-ahead (a space continues the typed text), Enter/Space choose, Escape returns to the trigger, Tab closes, a click outside closes; disabled rows are skipped, and a letter on the closed trigger opens the list without changing the value. `options` is `{ value, label, group?, disabled?, title? }`; consecutive options with the same `group` sit under one heading (what `<optgroup>` did). `variant="field"` is the bordered form control at the density's control height (30/32/36, 5px radius); `variant="inline"` is the borderless 24px Copilot composer style with the arrow on the left. A local look (the Compose From row, Writer paper fields, the Doc switcher, Provider fields) may override only the trigger's size, font, border, background, padding, radius, shadow and focus outline from the caller's own CSS, and must keep `min-width: 0` wherever the Select fills a grid column or flex row (the field variant's default minimum is 120px); the list's behavior and placement are never overridden. The chosen row is marked by a check and bold text, group headings are shown, long labels wrap in the list and truncate in the trigger.

### Icon sources and maintenance

- `svglib/` at the repository root is the local candidate SVG library and is ignored by Git. It is a design-time source, not an application asset directory: do not link, import, fetch, or serve it from product code, and do not make normal builds depend on its presence.
- Copy only the selected, license-verified and safely normalized icons into the existing resource location, `src/ui/icons.json`. Preserve its `data-ui` keys and state variants; keep source/license attribution alongside the vendored resources where required. A download-site comment alone does not establish an icon's license.
- Consolidate required icon credits in `THIRD_PARTY_LICENSES.md`: include the author, source, applicable license reference, and modification notice. Retain this notice with the relevant Web/application build artifacts through the existing asset-copy flow; a repository-only file is not the delivery contract. Do not invent an unspecified license version, remove existing third-party notices, or add a visible credit banner/dialog merely for this file-based attribution arrangement.
- This document is the authoritative place for reusable button classes, icon sizing/stroke policy, and their permitted exceptions. Changes apply across all application-owned UI surfaces; document content, scientific figures, and PDF page graphics are not UI icons. New visual presets still require the prototype review gate above before production migration.

## Reading-first reference detail

A reference detail leads with the Work identity: type, complete title, authors, venue, year, and citation information. Acquisition planning is not document provenance, so planner source labels do not appear beneath the title. Full-text availability is stated separately, with one primary action: open the selected main Doc when it exists, or enter the existing full-text acquisition area when it does not. Main means the user's selected default, not a system claim about the newest or published version.

The detail pane is 392 px on a regular desktop and 360 px at viewports up to 1100 px. It scrolls independently and uses 16/20/24 px inner padding for compact/regular/comfy density. A 20 px serif title and readable body type may wrap; long titles, DOI/arXiv identifiers, and Doc ids must wrap rather than create page-level horizontal overflow. These widths preserve useful room for bilingual actions while keeping the Library list and graph in context.

`Tabs` owns the tablist/tab/panel relationships, roving focus, and automatic Left/Right/Home/End activation. Reference content uses five tabs—Info, Abstract, BibTeX, Notes, Full text—and defaults to Info. Abstracts continue through the provider-HTML sanitizer and math renderer; BibTeX generation is unchanged. Notes remain a truthful view of the current read-only surface and say that editing is not available *here yet*, rather than defining notes as permanently read-only.

Icon-only copy and close actions use `IconButton`, so their accessible name and tooltip match. Cite-key and BibTeX copy actions report both success and denied clipboard access; a failed browser permission must never produce a copied confirmation.

## Document provenance and acquisition state

The Full text tab lists concrete Docs, not abstract “files”. Each row visibly states its Doc id, selected-main/additional position, and provenance. Provenance comes only from explicit Doc metadata: LaTeX `source.acquired_via` distinguishes `arxiv_eprint` and `user_latex_zip`; PDF metadata distinguishes `user_pdf_upload` and `arxiv_pdf` (the latter also records canonical arXiv ID and acquisition time, not a verified official version). Missing, unsupported, malformed, or unavailable metadata stays unknown. Origin paths and annotation data are neither a provenance source nor display copy.

Upload and arXiv acquisition use persistent `InlineMessage` task states before the document list. Queued/running jobs remain recoverable from WebSocket hello replay. A failure/interruption does not remove an existing Doc link, but neither the link nor the failed job proves the IR is healthy; the Reader remains authoritative after opening. Retry or replacement guidance stays available. Job and request updates are scoped to a Work session generation and job identity so late responses cannot attach after switching away and back.

## Full-text acquisition and safe update

The Full text tab offers arXiv PDF acquisition as the default when the Work has a resolved arXiv ID, with explicit LaTeX-source acquisition/upload retained. PDF acquisition always creates an additional immutable Doc; it does not target or replace an existing Doc and does not require annotation-count confirmation. A user may explicitly reacquire after a prior task finishes; this creates a new Job and, on success, a new Doc even if the bytes match. Only a duplicate click while that same Work's PDF acquisition Job is queued/running reuses the in-flight Job. User PDF upload retains its existing per-Work identical-byte deduplication.

The existing LaTeX zip re-upload risk confirmation remains attached only to its exact LaTeX target. Known nonzero and unknown annotation counts require explicit confirmation; loading, busy, missing, and otherwise unavailable states block that replacement. A new target does not imply risk to another existing Doc. Retry starts a new risk check, and a fresh Work payload, target change, or known target job invalidates prior count and consent state. Dialog/method/submission generations prevent a late request from settling into a later flow. Submission uses a synchronous guard plus `Dialog` busy protection so duplicate submission, Escape, backdrop, and close cannot dismiss an in-flight request.

The file picker’s `accept` attribute is only guidance. Before HTTP submission, require a non-empty File whose name ends in `.zip` (case-insensitive), show a localized field error otherwise, and clear the native input value after every choice so selecting the same filename again still produces a deliberate change. The backend remains authoritative for ZIP structure and LaTeX validity.

The update action belongs to a concrete Doc only when that Doc id exactly equals the backend-derived arXiv or upload target. Provenance labels and arbitrary Doc-id prefixes are presentation data, not eligibility. arXiv PDF-only failures direct the user to upload a LaTeX source archive rather than retrying an impossible source path.

## Document deletion pattern

Document deletion is global physical deletion, not unlinking from the current Work. Its dialog identifies the selected Doc, fetches the current annotation count only after entry, and separately states that body content, current annotations, and historical archives are deleted and the Doc is removed from every linked Work. Keep deletion confirmation disabled while the count loads; cancellation remains available. A failed count request is an explicit unknown state, never zero, and still permits explicit confirmation. Late count responses from a closed or changed Doc session are ignored.

HTTP success, busy 409, already-missing 404, and other errors retain their established server semantics. The UI supplies explanation and recovery without changing the API or moving annotation archival responsibility into the browser.

## Extending the foundation

Extract a primitive from a real consumer and give it interaction responsibility, not only a CSS wrapper. Reuse the public interface first; add a prop or primitive when the consumer demonstrates a distinct behavior. Writer and ImportDialog remain separate until a ticket explicitly migrates them.

Validate behavior at public props/keyboard/focus or feature HTTP/WS/callback seams. Happy DOM cannot prove layout: use the real application in a browser for representative theme, language, density, and desktop viewport combinations, recording actual pane/dialog dimensions and any unverified cases.

### Explicit visual roles (approved prototype B)

`Button`, `ActionButton` and `IconButton` accept `appearance="quiet" | "secondary" | "primary"`
with `tone="neutral" | "danger"`. Explicit appearance excludes legacy `variant` in the type
interface. Omitted appearance preserves legacy classes; `unstyled` still keeps local geometry.
`iconSize="small" | "regular" | "navigation"` may be used alone with a legacy surface.
Import these controls/types through `src/ui/index.ts`.

- `ui-action` owns only visual transitions, not hit-box, padding, typography or layout.
- `ui-action--quiet` hides ordinary resting background/border/shadow, excluding persistent
  `aria-pressed`/`aria-expanded` state; hover/pressed reuse existing tokens.
- `ui-action--secondary` is the existing flat ordinary surface; `ui-action--primary` keeps
  the existing primary palette. `ui-action--danger` supplies semantic danger, not new behavior.
- `ui-icon` and `ui-icon-size--small/regular/navigation` pair **18/24/33 CSSpx** artwork with
  **7/3, 1.75, 14/11** resource-unit strokes on the 24-unit canvas (target T=1.75 CSSpx).
  Ordinary SVG scaling preserves browser page zoom; no non-scaling-stroke or zoom/DPR correction.
  Resources must have no child stroke-width override; fill-only artwork does not acquire a stroke.
  Callers must not override a selected preset's size or stroke.

Roles are opt-in capabilities, not permission to migrate unlisted controls. Quiet production
adoption is limited to Graph zoom± and PDF toolbar previous/next/go/copy/search/zoom±/fit-width/
fit-page/download. The first consumer is Graph zoom± (small18, quiet); other feature migrations
require their approved entries. Glyph fallback remains localized visible text with usable width.
The PDF floating tool-toggle is glyph-only small18 with its original surface; the mixed annotation
kind+page label, circular color dots/downward palette, Plan telescope24 and navigation
33 target/selected indicators remain finite preservation exceptions. Scientific/document/PDF/graph
content is never targeted by these classes. Preserve local geometry, density, callbacks, focus and
tooltip lifecycle; no global resets or caller-specific optical patches.

Mail icon-button exception (user decision, Mail closing review 2026-10-09): the Mail message toolbar's
**reply-all** button (`data-ui="mail-reply-all"`) keeps the lucide glyph because the Dazzle collection has no
reply-all artwork; the other Mail icon buttons use Dazzle. This is a finite preservation exception, not a
precedent for other lucide controls.

Research navigation icon exception (user review of the approved prototype, 2026-11-29): the main navigation's
**Research** entry (`data-ui="navigate-view"`, `data-ui-key="research"`, catalog variant `navigate-view/flask-conical`)
uses the lucide **FlaskConical** glyph, because the Dazzle collection has no flask or research artwork. The prototype
the user approved on 2026-11-29 shows it; the entry's provenance record is `set: "lucide"` and the glyph is credited
in the Lucide section of [`THIRD_PARTY_LICENSES.md`](../../THIRD_PARTY_LICENSES.md). A finite preservation exception,
not a precedent for other lucide controls.

Adopted Dazzle UI resources are traced in `src/ui/icons.provenance.json` (source filename,
original/normalized hashes, modifications and `data-ui`/variant), with the collection-level
CC Attribution notice in [`THIRD_PARTY_LICENSES.md`](../../THIRD_PARTY_LICENSES.md).
The license version is unspecified; the supplied collection permission is user-confirmed,
not an independent license audit. Use the developer-only `scripts/svg-import.ts` audit →
normalize → explicit-selection promote flow; never overwrite source assets or bypass the
runtime parser. Provenance is an attribution record, not a second action/style registry.
Normal Web and app asset-copy flows carry the adopted notice and compact provenance;
they must not consume the private source pack or normalized staging directory.

Provenance coverage (2026-10-23, svg-import repair): every `icons.json` resource has a
record whose `normalizedHash` is the SHA-256 of its exact catalog bytes (line endings
included), with one documented exception. Lucide records (`set: "lucide"`, `file` = the
lucide-react icon name) cover glyphs serialized from installed lucide-react 0.460.0 and are
credited in the Lucide section of the notice; `promote` validates and preserves them but
never writes them. The exception is the **frozen pre-provenance glyphs** listed with their
hashes in `tests/fixtures/legacy-icons.json`: glyphs already in the catalog at `7d85e04`,
before provenance existed, plus later byte-identical reuses of them. Their source was never
recorded, so no record may be invented for them; `promote` leaves them untouched. The list
only shrinks: a changed glyph or a new `data-ui` needs a real record, and migrating one
removes its line. `tests/icon-provenance.test.ts` checks hashes, this list and the notice's
Dazzle mappings against the shipped files.

Legacy migration (user decision 2026-10-23, reviewed per glyph in a private candidate
overview): the other 117 pre-provenance resources now use Dazzle artwork, rendered with the
`small` preset (the old glyphs were mostly 10–15 CSSpx; 18 is the nearest preset). Button
boxes are unchanged: where a button sized to its content (LaTeX
annotation editor buttons, the Task-note edit button, the reader undo FAB, RefCard icon
buttons, PDF selection copy), a local rule trims padding (or, for the bare copy button, the
artwork's margin) by the artwork growth. One user-decided exception: the Library label
swatch (`set-work-label`, 20 px circle with a 16 px interior) keeps the original 14 px
`ico-sm` rendering of its Dazzle circle, without a preset. Only two pre-provenance glyphs stay: the Plan telescope
(the existing preservation exception above, no Dazzle artwork) and the figure-invert
`contrast` state, kept by the user; its `sun` state is Dazzle, and both states share the
button's `small` preset.

Icon size follow-up (user decision 2026-10-24, shelf follow-up 10, after a browser review of the
migration): **icon-only buttons that share a row use the `small` preset with Dazzle artwork**, and the
same action draws the same artwork (the argument detail's edit/delete/close beside the graph's clear,
which shares the trash; the tutorial rail's more beside its collapse). Text buttons are not covered.
**Where the 18 px artwork fills a small hit box or sits beside running text, the control takes no
preset** and renders the catalog's default `ico-sm` (14 px, the pre-preset glyph size, with the local
size rules that already existed): the Plan list's completed fold and new-plan button (18×18), the
argument outline twisty (18×22), the Plan display-mode segments, and the Writer cell tools (edit,
comment 12 px; add-after 11 px). This is the same no-preset rendering as the label swatch, not a fourth
preset; its stroke is the old glyphs' thinner one. The completed fold's box is centred on the other
groups' status dot so all group labels start at the same edge. The task drawer's status buttons keep
`small`. Shelf summary values follow one alignment rule: right-aligned while one line, left-aligned
once a value wraps (a long note preview).
