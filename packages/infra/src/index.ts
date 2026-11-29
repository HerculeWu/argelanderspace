// @argelanderspace/infra — side-effect adapters behind the core ports:
// the Stage 5 tex compile-execution layer (tex/: latexmk workspaces, the
// argelander.sty instrumentation wrapper, pdftocairo/gs figures, the wired ingest),
// arXiv source acquisition (latex/arxiv-source.ts), the ADS / Crossref /
// OpenAlex metadata sources, and the config file. Pure logic stays in
// @argelanderspace/core; everything here does fs / network / subprocess.
//
// The pandoc pipeline and mupdf/Ghostscript rasterization were deleted in
// Stage 5 MS3b (the tex pipeline replaced them); the MinerU client,
// publisher-HTML fetcher, and PDF downloader are archived on `ocr-features`.

export * from "./arxiv-pdf.js";
export * from "./cli-launcher.js";
export * from "./config.js";
export * from "./config-chain.js";
// The proposing step of the line editor (`proposeConfigEdit`) stays inside the package: callers get the checked edit.
export {
  CONFIG_EDIT_REFUSALS,
  type ConfigChange,
  type ConfigEditRefusal,
  type ConfigEditResult,
  checkConfigEdit,
  editConfigText,
} from "./config-edit.js";
export * from "./config-write.js";
export {
  ADS_CREDENTIAL_FILE_NAME,
  ADS_TOKEN_ID,
  CREDENTIAL_FILE_NAME,
  CREDENTIAL_STORE_METHODS,
  type CredentialErrorCode,
  type CredentialPurpose,
  type CredentialStatusResult,
  type CredentialStore,
  type CredentialStoreOptions,
  createAdsCredentialStore,
  createCredentialStore,
  createNapiKeychainBackend,
  type DeleteCredentialResult,
  type GetCredentialResult,
  type KeychainBackend,
  type SetCredentialOptions,
  type SetCredentialResult,
} from "./credential-store.js";
export * from "./environment.js";
export * from "./global-dirs.js";
export * from "./latex/arxiv-source.js";
export * from "./lib/bounded-process.js";
export * from "./lib/http.js";
export * from "./lib/observe.js";
export * from "./lib/proc.js";
export * from "./lib/pyjson.js";
export * from "./lib/untar.js";
export * from "./lib/unzip.js";
export * from "./lib/zip.js";
export * from "./log/index.js";
export * from "./mail/account-store.js";
export * from "./mail/inbox-watch.js";
export * from "./mail/outgoing.js";
export * from "./mail/parse.js";
export * from "./mail/protocol.js";
export * from "./mail/protocol-manage.js";
export * from "./recent-projects.js";
export * from "./shelf/store.js";
export * from "./sources/ads.js";
export * from "./sources/ads-discovery.js";
export * from "./sources/ads-libraries.js";
export * from "./sources/ads-search.js";
export * from "./sources/ads-token-test.js";
export * from "./sources/cache.js";
export * from "./sources/crossref.js";
export * from "./sources/openalex.js";
export * from "./tex/compile.js";
export * from "./tex/failure-log.js";
export * from "./tex/figures.js";
export * from "./tex/ingest.js";
export * from "./tex/instrument.js";
export * from "./tex/proc.js";
export * from "./tex/sandbox.js";
export * from "./tex/sandbox-view.js";
export * from "./tex/toolchain.js";
export * from "./tex/workspace.js";
export * from "./tutorial-folder.js";
export * from "./tutorial-progress.js";
