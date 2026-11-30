/**
 * Glue the acquisition layer onto the library store (bibgraph/acquire/run.py).
 *
 * - {@link addBibRecords} — turn parsed `.bib` entries into library works
 *   (upserted, so they merge with already-ingested papers by DOI/arXiv/title).
 * - {@link enrichAndPlan} — run every work through the resolution chain
 *   (ADS▸Crossref▸OpenAlex) and the source planner, stamping `Work.resolution`
 *   and `Work.acquisition`.
 *
 * The top-level `acquireReferences` orchestration (load → seed → add bib →
 * enrich+plan → graph → save) lives in `library/build.ts` so it can reuse the
 * store's paths and graph cache.
 *
 * Port note: {@link enrichAndPlan} is async because the source ports are
 * (Python was synchronous); `log.info` lines are not ported.
 */

import { pyOr } from "../documents/pyregex.js";
import { citeKeyPool } from "../library/cite-key-pool.js";
import { assignCiteKey } from "../library/graph.js";
import type { MetadataSources } from "../library/sources.js";
import {
  type BibExtras,
  canonicalId,
  emptyWork,
  fillBibExtras,
  type LibraryStore,
  type Work,
} from "../library/store.js";
import type { AdsBibFields, BibRecord } from "./bibtex.js";
import { isConf, parseAdsBibtexFields } from "./bibtex.js";
import { type AcquisitionPlan, classify, planSources, planToDict } from "./planner.js";
import { resolveWork } from "./resolve.js";

/** Build a library {@link Work} from one parsed `.bib` entry. */
export function workFromBibrecord(rec: BibRecord): Work {
  const [, label] = classify(rec.doi, rec.journal);
  const venue = (pyOr(label, rec.journal) as string | undefined) ?? null;
  return {
    ...emptyWork(
      canonicalId({ doi: rec.doi, arxiv: rec.arxivId, title: rec.title, year: rec.year })
    ),
    title: rec.title,
    authors: [...rec.authors],
    year: rec.year,
    venue,
    journal: (pyOr(label) as string | undefined) ?? null,
    type: isConf(rec) ? "conf" : "article",
    doi: rec.doi,
    arxiv_id: rec.arxivId,
    origin: "bib",
  };
}

/** Upsert each record (merges with existing works on shared identity keys). */
export function addBibRecords(store: LibraryStore, records: readonly BibRecord[]): Work[] {
  const out: Work[] = [];
  for (const rec of records) {
    out.push(store.upsert(workFromBibrecord(rec)));
  }
  return out;
}

/** Compute the acquisition plan for a (resolved) work. */
export function planFor(w: Work): AcquisitionPlan {
  return planSources({
    doi: w.doi,
    arxivId: w.arxiv_id,
    bibcode: w.bibcode,
    title: w.title,
    year: w.year,
    journal: w.journal,
    venue: w.venue,
  });
}

/**
 * The acquisition plan as it is stored on a Work: the plan plus `ingested_doc` when the Work already has a reader
 * rendering. Every writer of `Work.acquisition` uses this, so re-planning an unchanged Work stores the same object.
 */
export function storedPlanFor(w: Work): Record<string, unknown> {
  const acq = planToDict(planFor(w));
  if (w.doc_ids.length > 0) acq.ingested_doc = w.doc_ids[0];
  return acq;
}

/** The BibTeX-entry fields a Work keeps, from a parsed entry. */
export function bibExtrasOf(f: AdsBibFields): BibExtras {
  return {
    author_names: f.authorNames,
    title_protected: f.titleProtected,
    booktitle: f.booktitle,
    archive_prefix: f.archivePrefix,
    primary_class: f.primaryClass,
    keywords: f.keywords,
    adsurl: f.adsurl,
    adsnote: f.adsnote,
  };
}

/** Resolve metadata + compute the source plan for every saved work. */
export async function enrichAndPlan(
  store: LibraryStore,
  sources: MetadataSources,
  dataDir?: string
): Promise<LibraryStore> {
  // cite_key is assign-only (Stage 7 MS1): an existing user-visible key is
  // never rewritten; new works are assigned keys that avoid every key
  // already in the store.
  // (a key that would name a folder already standing in the argument library is avoided too, when the data directory is known)
  const usedKeys =
    dataDir === undefined
      ? new Set(store.works.map((w) => w.cite_key).filter((k): k is string => !!k))
      : citeKeyPool(dataDir, store.works);
  for (const w of store.works) {
    await resolveWork(w, sources);
    // backfill the short journal label now that resolution may have found a
    // DOI (e.g. an arXiv-only ApJS work gains its 10.3847 DOI → "ApJS").
    const [pub, label] = classify(w.doi, w.journal || w.venue);
    if (pub && label && !w.journal) w.journal = label;
    if (!w.cite_key) w.cite_key = assignCiteKey(w, usedKeys);
    w.acquisition = storedPlanFor(w);
  }
  await enrichBibFields(store, sources.ads);
  return store;
}

/**
 * Back-fill bibliography fields (volume/number/pages/eid/month/journal_macro)
 * from the ADS BibTeX export — one batched request per build for every work
 * that has a bibcode but no back-fill yet. Only ABSENT fields are set: the
 * resolution chain stays authoritative for existing metadata. A failed or
 * partial export leaves `bib_fields` unset, so those works are retried on the
 * next build; `library build --offline` never reaches the network (the ADS
 * client returns null when disabled).
 */
export async function enrichBibFields(
  store: LibraryStore,
  ads: MetadataSources["ads"]
): Promise<void> {
  // Also a Work back-filled before the entry's own names and ADS fields were kept (issue 1): it is asked for once
  // more and only its blank fields are filled.
  const pending = store.works.filter(
    (w) => w.bibcode && (!w.bib_fields || (w.bib_fields === "ads" && w.author_names.length === 0))
  );
  if (!pending.length) return;
  const text = await ads.exportBibtex(pending.map((w) => w.bibcode as string));
  if (!text) return;
  const fields = parseAdsBibtexFields(text);
  for (const w of pending) {
    const f = fields.get(w.bibcode as string);
    if (!f) continue;
    w.volume = w.volume ?? f.volume;
    w.number = w.number ?? f.number;
    w.pages = w.pages ?? f.pages;
    w.eid = w.eid ?? f.eid;
    w.month = w.month ?? f.month;
    w.journal_macro = w.journal_macro ?? f.journalMacro;
    fillBibExtras(w, bibExtrasOf(f));
    w.bib_fields = "ads";
  }
}
