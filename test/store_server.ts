/**
 * An in-process implementation of the API's /v3/store endpoints over a
 * ProtocolStore — the fake `fetch` the remote-adapter and sync tests drive
 * (the TypeScript counterpart of the Ruby spec's in-process remote).
 */
import { digestOf, type ProtocolStore } from "../src/store/protocol.js";

function stripTag(value: string): string {
  const stripped = value.trim().replace(/^W\//i, "").trim();
  return stripped.startsWith('"') && stripped.endsWith('"') && stripped.length >= 2 ? stripped.slice(1, -1) : stripped;
}

function etagList(header: string | null): string[] {
  if (!header) return [];
  return header.split(",").map((part) => stripTag(part)).filter((part) => part.length > 0);
}

export interface StoreServerOptions {
  keyPageSize?: number;
  journalPageSize?: number;
}

export function storeServer(store: ProtocolStore, opts: StoreServerOptions = {}): typeof fetch {
  const keyPageSize = opts.keyPageSize ?? 100;
  const journalPageSize = opts.journalPageSize ?? 1000;
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers ?? {});
    const path = decodeURIComponent(url.pathname);

    const json = (body: unknown, status: number, extra: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...extra } });
    const problem = (status: number, title: string, detail?: string) =>
      new Response(JSON.stringify({ title, status, ...(detail ? { detail } : {}) }), {
        status,
        headers: { "content-type": "application/problem+json" },
      });

    if (path === "/v3/store/generation" && method === "GET") {
      return json({ generation: store.generation, head_seq: store.journal.lastSeq }, 200);
    }

    if (path === "/v3/store/journal" && method === "GET") {
      const since = Number(url.searchParams.get("since") ?? "0");
      const limit = Number(url.searchParams.get("limit") ?? String(journalPageSize));
      const all = store.journalEntries(since);
      const page = all.slice(0, limit);
      const hasMore = all.length > limit;
      const body = page.map((e) => JSON.stringify(e)).join("\n") + (page.length ? "\n" : "");
      const h: Record<string, string> = { "content-type": "application/x-ndjson" };
      if (hasMore && page.length) {
        h.link = `</v3/store/journal?since=${page[page.length - 1]!.seq}&limit=${limit}>; rel="next"`;
      }
      return new Response(body, { status: 200, headers: h });
    }

    if (path === "/v3/store/keys" && method === "GET") {
      const limit = Math.min(keyPageSize, Number(url.searchParams.get("limit") ?? String(keyPageSize)));
      const cursor = url.searchParams.get("cursor") ?? "";
      const items = store
        .keys()
        .sort()
        .map((key) => ({ key, digest: store.digest(key) }))
        .filter((item) => item.key > cursor);
      const page = items.slice(0, limit);
      const next = items.length > limit && page.length ? page[page.length - 1]!.key : null;
      return json({ items: page, next_cursor: next }, 200);
    }

    const match = /^\/v3\/store\/objects\/(.+)$/.exec(path);
    if (!match) return problem(404, "Not Found", `no route ${method} ${path}`);
    const key = match[1]!;
    const exists = store.exist(key);
    const value = exists ? store.get(key) : undefined;
    const digest = exists ? (store.digest(key) ?? digestOf(value)) : null;
    const etag = digest ? `"${digest}"` : null;

    if (method === "GET" || method === "HEAD") {
      if (!exists) return problem(404, "Not Found", `unknown key ${key}`);
      const inm = headers.get("if-none-match");
      if (inm && inm.split(",").map((t) => stripTag(t)).includes("*")) return new Response(null, { status: 304, headers: { etag: etag! } });
      if (inm && etagList(inm).includes(digest!)) return new Response(null, { status: 304, headers: { etag: etag! } });
      if (method === "HEAD") return new Response(null, { status: 200, headers: { etag: etag! } });
      return new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json", etag: etag! } });
    }

    if (method === "PUT") {
      const ifMatch = headers.get("if-match");
      const ifNoneMatch = headers.get("if-none-match");
      if (ifMatch !== null) {
        const ok = ifMatch.trim() === "*" ? exists : exists && etagList(ifMatch).includes(digest!);
        if (!ok) return problem(412, "Precondition Failed", `If-Match does not name the stored digest of ${key}`);
      }
      if (ifNoneMatch !== null) {
        const tags = etagList(ifNoneMatch);
        const ok = tags.includes("*") ? !exists : !exists || !tags.includes(digest!);
        if (!ok) return problem(412, "Precondition Failed", `${key} exists with digest ${digest}`);
      }
      const body = JSON.parse(String(init?.body ?? "null")) as unknown;
      const revision = store.put(key, body);
      return json({ key, digest: revision.digest, revision: revision.revision }, exists ? 200 : 201, { etag: `"${revision.digest}"` });
    }

    if (method === "DELETE") {
      if (!exists) return problem(404, "Not Found", `unknown key ${key}`);
      const ifMatch = headers.get("if-match");
      if (ifMatch !== null && !(ifMatch.trim() === "*" || etagList(ifMatch).includes(digest!))) {
        return problem(412, "Precondition Failed", `If-Match does not name the stored digest of ${key}`);
      }
      store.delete(key);
      return new Response(null, { status: 204 });
    }

    return problem(405, "Method Not Allowed", `${method} ${path}`);
  }) as typeof fetch;
}
