import { describe, expect, it } from "vitest";
import { ConflictError, ProtocolStore, RemoteAdapter, RemoteStoreError, digestOf } from "../src/store/index.js";
import { storeServer } from "./store_server.js";

// The store-protocol remote adapter over api.relaton.org (relaton-ts#28):
// the HTTP mapping exercised against an in-process server implementing the
// API's /v3/store endpoints.

function adapterFor(store: ProtocolStore, opts: { token?: string } = {}): RemoteAdapter {
  return new RemoteAdapter({
    base: "https://api.test",
    token: opts.token,
    fetchImpl: storeServer(store),
    maxRetries: 0,
  });
}

describe("RemoteAdapter", () => {
  it("gets a stored value and answers undefined for a 404", async () => {
    const store = new ProtocolStore();
    store.put("ISO 19115-1:2014", { key: "ISO 19115-1:2014" });
    const remote = adapterFor(store);
    expect(await remote.get("ISO 19115-1:2014")).toEqual({ key: "ISO 19115-1:2014" });
    expect(await remote.get("NOPE")).toBeUndefined();
  });

  it("sends If-None-Match and answers undefined on 304", async () => {
    const store = new ProtocolStore();
    const value = { t: 1 };
    store.put("k", value);
    const remote = adapterFor(store);
    expect(await remote.get("k", { ifChanged: digestOf(value) })).toBeUndefined();
    expect(await remote.get("k", { ifChanged: "sha256:00" })).toEqual(value);
  });

  it("reads the digest from the HEAD ETag and answers null for an unknown key", async () => {
    const store = new ProtocolStore();
    store.put("k", { t: 1 });
    const remote = adapterFor(store);
    expect(await remote.digest("k")).toBe(digestOf({ t: 1 }));
    expect(await remote.exists("k")).toBe(true);
    expect(await remote.digest("NOPE")).toBeNull();
  });

  it("puts a value and returns the stored digest", async () => {
    const store = new ProtocolStore();
    const remote = adapterFor(store, { token: "secret" });
    expect(await remote.put("k", { t: 2 })).toBe(digestOf({ t: 2 }));
    expect(store.get("k")).toEqual({ t: 2 });
  });

  it("putIfUnchanged sends If-Match / If-None-Match: * and raises ConflictError on 412", async () => {
    const store = new ProtocolStore();
    store.put("k", { t: 1 });
    const remote = adapterFor(store);
    await expect(remote.putIfUnchanged("k", { t: 2 }, "sha256:00")).rejects.toBeInstanceOf(ConflictError);
    expect(await remote.putIfUnchanged("k", { t: 2 }, digestOf({ t: 1 }))).toBe(digestOf({ t: 2 }));

    await expect(remote.putIfUnchanged("k", { t: 3 }, null)).rejects.toBeInstanceOf(ConflictError);
    expect(await remote.putIfUnchanged("new", { t: 3 }, null)).toBe(digestOf({ t: 3 }));
  });

  it("deletes a key: true on 204, false on 404, ConflictError on a mismatched If-Match", async () => {
    const store = new ProtocolStore();
    store.put("k", { t: 1 });
    const remote = adapterFor(store, { token: "secret" });
    await expect(remote.delete("k", { ifMatch: "sha256:00" })).rejects.toBeInstanceOf(ConflictError);
    expect(await remote.delete("k", { ifMatch: digestOf({ t: 1 }) })).toBe(true);
    expect(await remote.delete("k")).toBe(false);
    expect(store.exist("k")).toBe(false);
  });

  it("tails the journal across Link: rel=next pages", async () => {
    const store = new ProtocolStore();
    store.put("a", 1);
    store.put("b", 2);
    store.put("c", 3);
    const remote = new RemoteAdapter({
      base: "https://api.test",
      fetchImpl: storeServer(store, { journalPageSize: 2 }),
    });
    const entries = await remote.journal(0);
    expect(entries.map((e) => e.op)).toEqual(["put", "put", "put"]);
    expect(entries.map((e) => e.key)).toEqual(["a", "b", "c"]);
    expect(await remote.journal(entries[entries.length - 1]!.seq)).toEqual([]);
  });

  it("reports the generation epoch and journal head", async () => {
    const store = new ProtocolStore();
    store.put("a", 1);
    const remote = adapterFor(store);
    expect(await remote.state()).toEqual({ generation: 1, head_seq: 1 });
    store.bumpGeneration();
    expect(await remote.generation()).toBe(2);
    expect(await remote.headSeq()).toBe(2);
  });

  it("walks the key listing with digests across next_cursor pages", async () => {
    const store = new ProtocolStore();
    store.put("a", 1);
    store.put("b", 2);
    store.put("c", 3);
    const remote = new RemoteAdapter({
      base: "https://api.test",
      fetchImpl: storeServer(store, { keyPageSize: 2 }),
    });
    expect(await remote.keyDigests()).toEqual([
      { key: "a", digest: digestOf(1) },
      { key: "b", digest: digestOf(2) },
      { key: "c", digest: digestOf(3) },
    ]);
    expect(await remote.keys()).toEqual(["a", "b", "c"]);
  });

  it("raises RemoteStoreError with the status on a non-2xx it does not treat as a result", async () => {
    const remote = new RemoteAdapter({
      base: "https://api.test",
      fetchImpl: (async () => new Response("boom", { status: 500 })) as typeof fetch,
      maxRetries: 0,
    });
    await expect(remote.get("k")).rejects.toMatchObject({ name: "RemoteStoreError", status: 500 });
    await expect(remote.get("k")).rejects.toBeInstanceOf(RemoteStoreError);
  });

  it("retries a transient 503 on a GET", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      if (calls === 1) return new Response("busy", { status: 503, headers: { "retry-after": "0.001" } });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const remote = new RemoteAdapter({ base: "https://api.test", fetchImpl, maxRetries: 2 });
    expect(await remote.get("k")).toEqual({ ok: true });
    expect(calls).toBe(2);
  });
});
