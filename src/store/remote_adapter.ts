/**
 * The store-protocol remote adapter for api.relaton.org (relaton-ts#28, the
 * API's /v3/store endpoints): the HTTP mapping of the protocol — conditional
 * reads by digest, conditional writes (`If-Match` / `If-None-Match: *`),
 * journal tailing, generation reporting and the key listing. The TypeScript
 * counterpart of `Relaton::Store::RemoteAdapter` (relaton#555).
 *
 *   get(key)                   GET  /v3/store/objects/{key}  -> 200 | 404
 *   get(key, ifChanged: d)     GET  If-None-Match: "d"       -> 304 => undefined
 *   put(key, value)            PUT  /v3/store/objects/{key}  -> 200/201
 *   putIfUnchanged(k, v, d)    PUT  If-Match: "d" (If-None-Match: * when d
 *                              is null) -> 412 => ConflictError
 *   delete(key)                DELETE -> 204 | 404
 *   digest(key)                HEAD -> ETag (the digest), 404 => null
 *   journal(since)             GET  /v3/store/journal?since=seq -> NDJSON
 *   state() / generation()     GET  /v3/store/generation -> {generation, head_seq}
 *   keyDigests() / keys()      GET  /v3/store/keys
 */
import { ConflictError, digestOf, stripTrailingSlashes, type JournalEntry } from "./protocol.js";

export class RemoteStoreError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "RemoteStoreError";
    this.status = status;
  }
}

export interface RemoteAdapterOptions {
  /** The API base URL; defaults to https://api.relaton.org. */
  base?: string;
  /** Admin bearer token for the write half (PUT/DELETE). */
  token?: string;
  /** Injected transport (tests). */
  fetchImpl?: typeof fetch;
  /** Retries for a transient 429/503 on GET/HEAD. */
  maxRetries?: number;
}

export interface StoreState {
  generation: number;
  head_seq: number;
}

export interface KeyDigest {
  key: string;
  digest: string | null;
}

const RETRYABLE = new Set([429, 503]);
const MAX_RETRY_WAIT = 5;
/** The API's page-size cap for /v3/store/keys. */
const KEY_PAGE_MAX = 10_000;

export class RemoteAdapter {
  readonly base: string;
  readonly token: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;

  constructor(opts: RemoteAdapterOptions = {}) {
    this.base = stripTrailingSlashes(opts.base ?? "https://api.relaton.org");
    this.token = opts.token;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.maxRetries = opts.maxRetries ?? 2;
  }

  /** The stored value; `ifChanged` answers undefined when the digest matches. */
  async get(key: string, opts: { ifChanged?: string | null } = {}): Promise<unknown> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (opts.ifChanged) headers["If-None-Match"] = quote(opts.ifChanged);
    const res = await this.request("GET", this.objectPath(key), { headers });
    if (res.status === 304 || res.status === 404) return undefined;
    await this.check(res);
    return JSON.parse(await res.text());
  }

  /** The key's current digest (HEAD), or null when the key is not stored. */
  async digest(key: string): Promise<string | null> {
    const res = await this.request("HEAD", this.objectPath(key));
    if (res.status === 404) return null;
    await this.check(res);
    return unquote(res.headers.get("etag"));
  }

  async exists(key: string): Promise<boolean> {
    return (await this.digest(key)) !== null;
  }

  /** Store a value unconditionally; returns the stored digest. */
  async put(key: string, value: unknown): Promise<string> {
    const res = await this.request("PUT", this.objectPath(key), {
      headers: this.jsonHeaders(),
      body: JSON.stringify(value),
    });
    await this.check(res);
    return unquote(res.headers.get("etag")) ?? digestOf(value);
  }

  /**
   * Store a value only while the stored digest is `digest` (null: the key
   * must not exist). Raises ConflictError on the API's 412.
   */
  async putIfUnchanged(key: string, value: unknown, digest: string | null): Promise<string> {
    const headers = this.jsonHeaders();
    if (digest === null) headers["If-None-Match"] = "*";
    else headers["If-Match"] = quote(digest);
    const res = await this.request("PUT", this.objectPath(key), {
      headers,
      body: JSON.stringify(value),
    });
    if (res.status === 412) throw new ConflictError(`digest conflict for ${JSON.stringify(key)}`);
    await this.check(res);
    return unquote(res.headers.get("etag")) ?? digestOf(value);
  }

  /** Delete a key (404 answers false); `ifMatch` makes it digest-conditional. */
  async delete(key: string, opts: { ifMatch?: string | null } = {}): Promise<boolean> {
    const headers: Record<string, string> = {};
    if (opts.ifMatch) headers["If-Match"] = quote(opts.ifMatch);
    if (this.token) headers["Authorization"] = `Bearer ${this.token}`;
    const res = await this.request("DELETE", this.objectPath(key), { headers });
    if (res.status === 404) return false;
    if (res.status === 412) throw new ConflictError(`digest conflict for ${JSON.stringify(key)}`);
    await this.check(res);
    return true;
  }

  /** Every journal record after `since` (exclusive), across pages. */
  async journal(since = 0, limit?: number): Promise<JournalEntry[]> {
    const entries: JournalEntry[] = [];
    let cursor = since;
    for (;;) {
      const params = new URLSearchParams({ since: String(cursor) });
      if (limit !== undefined) params.set("limit", String(limit));
      const res = await this.request("GET", `/v3/store/journal?${params.toString()}`);
      await this.check(res);
      const lines = (await res.text())
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (!lines.length) break;
      for (const line of lines) {
        const entry = JSON.parse(line) as JournalEntry;
        entries.push(entry);
        cursor = entry.seq;
      }
      if (!(res.headers.get("link") ?? "").includes('rel="next"')) break;
    }
    return entries;
  }

  /** The store state: the generation epoch and journal head seq. */
  async state(): Promise<StoreState> {
    const res = await this.request("GET", "/v3/store/generation");
    await this.check(res);
    return (await res.json()) as StoreState;
  }

  async generation(): Promise<number> {
    return (await this.state()).generation;
  }

  async headSeq(): Promise<number> {
    return (await this.state()).head_seq;
  }

  /**
   * The key listing with digests, across pages. The page size is the API's
   * maximum (10,000 keys) — the first-adopt walk of the corpus is ~100
   * requests instead of ~1,000.
   */
  async keyDigests(flavor?: string): Promise<KeyDigest[]> {
    const out: KeyDigest[] = [];
    let cursor: string | null = null;
    for (;;) {
      const params = new URLSearchParams({ limit: String(KEY_PAGE_MAX) });
      if (cursor) params.set("cursor", cursor);
      if (flavor) params.set("flavor", flavor);
      const qs = params.toString();
      const res = await this.request("GET", `/v3/store/keys?${qs}`);
      await this.check(res);
      const page = (await res.json()) as { items?: KeyDigest[]; next_cursor?: string | null };
      out.push(...(page.items ?? []));
      cursor = page.next_cursor ?? null;
      if (!cursor) break;
    }
    return out;
  }

  async keys(flavor?: string): Promise<string[]> {
    return (await this.keyDigests(flavor)).map((item) => item.key);
  }

  private objectPath(key: string): string {
    return `/v3/store/objects/${encodeURIComponent(key)}`;
  }

  private jsonHeaders(): Record<string, string> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.token) headers["Authorization"] = `Bearer ${this.token}`;
    return headers;
  }

  private async request(
    method: string,
    path: string,
    init: { headers?: Record<string, string>; body?: string } = {},
  ): Promise<Response> {
    const url = `${this.base}${path}`;
    let attempt = 0;
    for (;;) {
      const res = await this.fetchImpl(url, { method, headers: init.headers, body: init.body });
      if (
        (method === "GET" || method === "HEAD") &&
        RETRYABLE.has(res.status) &&
        attempt < this.maxRetries
      ) {
        attempt += 1;
        await sleep(retryDelay(res, attempt));
        continue;
      }
      return res;
    }
  }

  private async check(res: Response): Promise<void> {
    if (res.status >= 200 && res.status < 300) return;
    let detail = "";
    try {
      const parsed = (await res.clone().json()) as { detail?: string; title?: string };
      detail = parsed.detail ?? parsed.title ?? "";
    } catch {
      // not problem+json — the status alone
    }
    throw new RemoteStoreError(
      detail ? `store protocol request failed: ${res.status}: ${detail}` : `store protocol request failed: ${res.status}`,
      res.status,
    );
  }
}

function quote(digest: string): string {
  return `"${digest}"`;
}

function unquote(value: string | null): string | null {
  if (value === null) return null;
  const stripped = value.trim().replace(/^W\//i, "").trim();
  if (stripped.startsWith('"') && stripped.endsWith('"') && stripped.length >= 2) {
    return stripped.slice(1, -1);
  }
  return stripped;
}

function retryDelay(res: Response, attempt: number): number {
  const after = Number(res.headers.get("retry-after") ?? "");
  if (Number.isFinite(after) && after > 0) return Math.min(after, MAX_RETRY_WAIT);
  return 0.5 * attempt;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
