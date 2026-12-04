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

  it("renders ISO 9001:2015 in ISO 690 with the primary identifier only", () => {
    expect(toIso690(iso9001)).toBe(
      "INTERNATIONAL ORGANIZATION FOR STANDARDIZATION (ISO). " +
        "_Quality management systems — Requirements_. 5th ed. " +
        "Geneva: International Organization for Standardization, 2015. ISO 9001:2015.",
    );
  });

  it("renders RFC 8446 in ISO 690 without a report number or the DOI", () => {
    expect(toIso690(rfc8446)).toBe(
      "E. Rescorla and INTERNET ENGINEERING TASK FORCE (IETF). " +
        "_The Transport Layer Security (TLS) Protocol Version 1.3_. " +
        "_RFC_, no. 8446. RFC Publisher, 2018. RFC 8446.",
    );
  });

  it("leads APA with the primary identifier only", () => {
    expect(toApa(iso9001)).toMatch(
      /^ISO 9001:2015\. \(2015\)\. Quality management systems — Requirements\. /,
    );
    expect(toApa(rfc8446)).toMatch(
      /^RFC 8446\. \(2018\)\. The Transport Layer Security \(TLS\) Protocol Version 1\.3\. /,
    );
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
    expect(toIso690(rec as never)).toBe("_A title_. 2020. X 1:2020.");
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
    expect(toIso690(rec as never)).toBe("_A title_. 2020. X 1.");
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
    expect(toIso690(rec as never)).toBe("_A title_. 2020. X 1.");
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

  it("keeps the report number of a technical report", () => {
    const rec = { ...base, type: "techreport", docnumber: "42" };
    expect(toIso690(rec as never)).toBe("_A title_. Report no. 42. 2020.");
  });
});
