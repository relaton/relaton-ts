import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { toIso690 } from "../src/iso690";
import { toApa } from "../src/cite_styles";
import { toBibtex } from "../src/bibtex";
import type { RelatonItem } from "../src/index.js";

function loadRecord(name: string): RelatonItem {
  const file = path.resolve(import.meta.dirname, "fixtures", name);
  return parse(readFileSync(file, "utf8")) as RelatonItem;
}

describe("full relaton-data standard records (relaton-api-js#216)", () => {
  const iso9001 = loadRecord("iso-9001-2015.yaml");
  const rfc8446 = loadRecord("RFC8446.yaml");

  it("renders ISO 9001:2015 with its designation leading the title", () => {
    expect(toIso690(iso9001)).toBe(
      "INTERNATIONAL ORGANIZATION FOR STANDARDIZATION (ISO). " +
        "_ISO 9001:2015 Quality management systems - Requirements_. 5th ed. " +
        "Geneva: International Organization for Standardization, 2015. " +
        "© 2015 ISO. Available from: https://www.iso.org/standard/62085.html. " +
        "Obsoletes: 2008. ISO 9001:2008. Obsoletes: 2009. " +
        "ISO 9001:2008/Cor 1:2009. Obsoleted by: 2026. ISO 9001:2026. " +
        "Updated by: 2024. ISO 9001:2015/Amd 1:2024.",
    );
  });

  it("renders RFC 8446 with its designation leading the title, its status " +
     "bare, and no report number", () => {
    expect(toIso690(rfc8446)).toBe(
      "E. Rescorla and INTERNET ENGINEERING TASK FORCE (IETF). " +
        "_RFC 8446 The Transport Layer Security (TLS) Protocol Version 1.3_. " +
        "PROPOSED STANDARD. RFC Publisher, 2018. _RFC_, no. 8446. " +
        "https://doi.org/10.17487/RFC8446. " +
        "Available from: https://www.rfc-editor.org/info/rfc8446. " +
        "Updates: RFC5705. Updates: RFC6066. Obsoleted by: RFC9846.",
    );
  });

  it("leads APA with the primary identifier only", () => {
    expect(toApa(iso9001).startsWith(
      "ISO 9001:2015. (2015). Quality management systems - Requirements. ",
    )).toBe(true);
    expect(toApa(rfc8446).startsWith(
      "RFC 8446. (2018). The Transport Layer Security (TLS) Protocol " +
        "Version 1.3.",
    )).toBe(true);
  });

  it("gives BibTeX the full composed title", () => {
    expect(toBibtex(iso9001)).toContain(
      "title = {Quality management systems — Requirements},",
    );
  });
});

describe("identifier and numeration selection", () => {
  const base = {
    title: [{ content: "A title" }],
    date: [{ type: "published", at: "2020" }],
  };

  it("cites the primary identifier over an earlier non-primary one", () => {
    const rec = {
      ...base,
      type: "standard",
      docidentifier: [
        { content: "X 1", type: "X" },
        { content: "X 1:2020", type: "X", primary: true },
      ],
    };
    expect(toIso690(rec as never)).toBe("_X 1:2020 A title_. 2020.");
  });

  it("cites the first identifier when none is primary", () => {
    const rec = {
      ...base,
      type: "standard",
      docidentifier: [
        { content: "X 1", type: "X" },
        { content: "X 2", type: "X" },
      ],
    };
    expect(toIso690(rec as never)).toBe("_X 1 A title_. 2020.");
  });

  it("skips a scoped identifier", () => {
    const rec = {
      ...base,
      type: "standard",
      docidentifier: [
        { content: "anchor-1", type: "X", scope: "anchor" },
        { content: "X 1", type: "X" },
      ],
    };
    expect(toIso690(rec as never)).toBe("_X 1 A title_. 2020.");
  });

  it("keeps every identifier of a book", () => {
    const rec = {
      ...base,
      type: "book",
      docidentifier: [
        { content: "978-0-00-000000-0", type: "ISBN" },
        { content: "10.1234/abcd", type: "DOI" },
      ],
    };
    expect(toIso690(rec as never)).toBe(
      "_A title_. 2020. ISBN 978-0-00-000000-0. https://doi.org/10.1234/abcd.",
    );
  });

  it("cites a technical report by its identifier, never a report number", () => {
    const rec = {
      ...base,
      type: "techreport",
      docidentifier: [{ content: "X 9001", type: "X", primary: true }],
      docnumber: "9001",
    };
    expect(toIso690(rec as never)).toBe("_A title_. 2020. X 9001.");
  });
});
