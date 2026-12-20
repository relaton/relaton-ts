import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ConflictError,
  FileSystemAdapter,
  Journal,
  MemoryAdapter,
  ProtocolStore,
  canonicalJson,
  canonicalSerialization,
  digestOf,
} from "../src/store/index.js";

// The store protocol (relaton-ts#28, lutaml/lutaml-store#35): the canonical
// serialization vectors and the local store (revisions, journal, conditional
// operations, generations).

interface Vector {
  name: string;
  value: unknown;
  canonical: string;
  digest: string;
}

const vectors = JSON.parse(
  readFileSync(join(import.meta.dirname, "fixtures", "store_canonical_vectors.json"), "utf8"),
) as { vectors: Vector[] };

describe("store protocol canonical vectors", () => {
  for (const vector of vectors.vectors) {
    it(`matches the canonical bytes and digest of ${vector.name}`, () => {
      expect(canonicalSerialization(vector.value)).toBe(vector.canonical);
      expect(digestOf(vector.value)).toBe(vector.digest);
    });
  }

  it("sorts object keys at every level and is independent of input order", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { y: 1, x: 2 }] } })).toBe(
      '{"a":{"c":[3,{"x":2,"y":1}],"d":2},"b":1}',
    );
    expect(digestOf({ b: [2, 3], a: 1 })).toBe(digestOf({ a: 1, b: [2, 3] }));
  });
});

describe("ProtocolStore", () => {
  it("stamps each put with the digest and the next revision", () => {
    const store = new ProtocolStore();
    const first = store.put("k", "a");
    expect(first).toEqual({ digest: digestOf("a"), revision: 1 });
    const second = store.put("k", "b");
    expect(second.revision).toBe(2);
    expect(store.revision("k")).toEqual(second);
    expect(store.digest("k")).toBe(digestOf("b"));
    expect(store.get("k")).toBe("b");
  });

  it("answers undefined from get when ifChanged names the stored digest", () => {
    const store = new ProtocolStore();
    store.put("k", { a: 1 });
    expect(store.get("k", { ifChanged: digestOf({ a: 1 }) })).toBeUndefined();
    expect(store.get("k", { ifChanged: "sha256:00" })).toEqual({ a: 1 });
  });

  it("putIfUnchanged enforces the expected digest", () => {
    const store = new ProtocolStore();
    store.put("k", "a");
    expect(() => store.putIfUnchanged("k", "b", "sha256:00")).toThrow(ConflictError);
    expect(store.putIfUnchanged("k", "b", digestOf("a")).revision).toBe(2);
    expect(() => store.putIfUnchanged("fresh", "x", "sha256:00")).toThrow(ConflictError);
    expect(store.putIfUnchanged("fresh", "x", null).revision).toBe(1);
  });

  it("journals puts, deletes and generation markers in wire order", () => {
    const store = new ProtocolStore();
    store.put("k", "a");
    store.delete("k");
    store.bumpGeneration();
    const entries = store.journalEntries();
    expect(entries.map((e) => [e.seq, e.op])).toEqual([
      [1, "put"],
      [2, "delete"],
      [3, "generation"],
    ]);
    expect(Object.keys(entries[0]!)).toEqual(["seq", "key", "digest", "op", "generation"]);
    expect(entries[1]!.digest).toBeNull();
    expect(store.generation).toBe(2);
    expect(store.journalEntries(1).map((e) => e.seq)).toEqual([2, 3]);
  });

  it("replays state and generation from the journal", () => {
    const journal = new Journal();
    const store = new ProtocolStore(new MemoryAdapter(), journal);
    store.put("k", "a");
    store.put("k", "b");
    store.delete("gone");
    store.bumpGeneration();

    const reopened = new ProtocolStore(new MemoryAdapter(), journal);
    expect(reopened.digest("k")).toBe(digestOf("b"));
    expect(reopened.revision("k")).toEqual({ digest: digestOf("b"), revision: 2 });
    expect(reopened.generation).toBe(2);
    expect(reopened.journal.lastSeq).toBe(4);
  });

  it("persists the journal as NDJSON and continues the seq across opens", () => {
    const dir = mkdtempSync(join(tmpdir(), "relaton-store-"));
    const path = join(dir, "journal.ndjson");
    const first = new Journal({ path });
    first.append({ op: "put", key: "k", digest: "sha256:aa" });
    first.append({ op: "put", key: "k2", digest: "sha256:bb" });
    expect(readFileSync(path, "utf8").trim().split("\n")).toHaveLength(2);

    const second = new Journal({ path });
    expect(second.lastSeq).toBe(2);
    expect(second.entries().map((e) => e.key)).toEqual(["k", "k2"]);
    expect(second.append({ op: "put", key: "k3", digest: "sha256:cc" }).seq).toBe(3);
    second.bumpGeneration();
    expect(second.generation).toBe(2);
  });

  it("FileSystemAdapter stores values in the directory across opens", () => {
    const dir = mkdtempSync(join(tmpdir(), "relaton-store-"));
    const adapter = new FileSystemAdapter(dir);
    adapter.set("ISO 9001:2015", { title: "QMS" });
    adapter.set("k2", [1, 2]);
    expect(adapter.get("ISO 9001:2015")).toEqual({ title: "QMS" });
    expect(adapter.exists("k2")).toBe(true);
    expect(adapter.keys()).toEqual(["ISO 9001:2015", "k2"]);

    const reopened = new FileSystemAdapter(dir);
    expect(reopened.get("k2")).toEqual([1, 2]);
    expect(reopened.delete("k2")).toBe(true);
    expect(reopened.delete("k2")).toBe(false);
    expect(reopened.exists("k2")).toBe(false);
  });

  it("a FileSystemAdapter + file journal store reopens with its state", () => {
    const dir = mkdtempSync(join(tmpdir(), "relaton-store-"));
    const store = new ProtocolStore(new FileSystemAdapter(dir), new Journal({ path: join(dir, "journal.ndjson") }));
    store.put("k", { v: 1 });
    store.bumpGeneration();
    store.put("k", { v: 2 });

    const reopened = new ProtocolStore(
      new FileSystemAdapter(dir),
      new Journal({ path: join(dir, "journal.ndjson") }),
    );
    expect(reopened.get("k")).toEqual({ v: 2 });
    expect(reopened.digest("k")).toBe(digestOf({ v: 2 }));
    expect(reopened.generation).toBe(2);
    expect(reopened.journal.lastSeq).toBe(3);
  });
});
