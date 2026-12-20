// The vocabulary mapping from a bibliographic item's wire type value to
// its ISO 690:2021 clause 8 resource kind (TemplateType). This table is
// the engine's charter — style instances select perType templates on kinds
// and never enumerate type synonyms. Unmapped values fall to the report
// kind (clause 8.11), the runner's fallback. A standard is its own kind:
// clause 8.11.1 gives it a form no report takes (the designation leads the
// title). (Port of relaton-render's Iso690::Kinds.)

const TO_KIND: Record<string, string> = {
  book: "monograph",
  booklet: "monograph",
  manual: "monograph",
  proceedings: "monograph",
  thesis: "monograph",
  standard: "standard",
  techreport: "report",
  report: "report",
  patent: "patent",
  journal: "continuing",
  serial: "continuing",
  "article-journal": "continuing",
  "article-magazine": "continuing",
  inbook: "component_part",
  incollection: "component_part",
  inproceedings: "component_part",
  article: "serial_part",
  // 8.5 computer programs, 8.6 cartographic materials, 8.7 audiovisual
  // resources, 8.9 music, 8.12 unpublished and archival materials, 8.13
  // datasets, 8.15 social media posts, 8.16 unpublished works. Art and
  // graphic material (8.8) has no wire type: a pack declares it through
  // `types`.
  software: "program",
  map: "cartographic",
  audiovisual: "audiovisual",
  film: "audiovisual",
  video: "audiovisual",
  broadcast: "audiovisual",
  music: "music",
  archival: "archival",
  dataset: "dataset",
  message: "social",
  unpublished: "unpublished",
  alert: "online",
  website: "webdoc",
  webresource: "webdoc",
  webpage: "webdoc",
  online: "online",
};

export const DEFAULT_KIND = "report";

export function mappedKind(type: string | undefined): boolean {
  return Object.prototype.hasOwnProperty.call(TO_KIND, type ?? "");
}

export function kindFor(type: string | undefined): string {
  return TO_KIND[type ?? ""] ?? DEFAULT_KIND;
}
