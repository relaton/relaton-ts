/**
 * The store protocol (lutaml/lutaml-store#35) in TypeScript, matching the
 * Ruby `Lutaml::Store::Protocol` and the relaton-api-js worker
 * (`lib/store_protocol.ts`): the canonical serialization and its digest,
 * revisions, the NDJSON journal, conditional operations and generation
 * epochs.
 *
 * The canonical serialization is the wire contract: a String is its bytes,
 * nil/undefined the empty string, a Hash/Array the compact JSON with object
 * keys sorted by code point, anything else its `String(value)` — the same
 * rules as `Protocol.canonical_bytes`. The digest is `sha256:<hex>` over
 * those bytes. `test/fixtures/store_canonical_vectors.json` pins the rule
 * (shared with the Ruby usage library).
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type JournalOp = "put" | "delete" | "generation";

export interface JournalEntry {
  seq: number;
  key: string | null;
  digest: string | null;
  op: JournalOp;
  generation: number;
}

export interface Revision {
  digest: string | null;
  revision: number;
}

/** Raised by putIfUnchanged when the stored digest is not the expected one. */
export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

/** Compare two strings by Unicode code point (Ruby's String ordering). */
export function compareCodePoints(a: string, b: string): number {
  const left = Array.from(a);
  const right = Array.from(b);
  const n = Math.min(left.length, right.length);
  for (let i = 0; i < n; i++) {
    const diff = left[i]!.codePointAt(0)! - right[i]!.codePointAt(0)!;
    if (diff !== 0) return diff;
  }
  return left.length - right.length;
}

/**
 * The canonical JSON text of a JSON value: compact, object keys sorted at
 * every level, strings escaped as JSON.stringify escapes them.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
    case "number":
    case "boolean":
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(",")}]`;
      }
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort(compareCodePoints);
      return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
    }
    default:
      return JSON.stringify(String(value));
  }
}

/**
 * The protocol's canonical serialization of a value
 * (`Lutaml::Store::Protocol.canonical_bytes`).
 */
export function canonicalSerialization(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "object") return canonicalJson(value);
  return String(value);
}

/** The protocol digest of canonical bytes: "sha256:<hex>". */
export function digestOfCanonical(canonical: string): string {
  return `sha256:${createHash("sha256").update(canonical, "utf8").digest("hex")}`;
}

/** The protocol digest of a value: "sha256:<hex>" over its canonical serialization. */
export function digestOf(value: unknown): string {
  return digestOfCanonical(canonicalSerialization(value));
}

/** The key-value adapter the store runs over. */
export interface KVAdapter {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  delete(key: string): boolean;
  exists(key: string): boolean;
  keys(): string[];
}

/** The in-memory adapter. */
export class MemoryAdapter implements KVAdapter {
  private values = new Map<string, unknown>();

  get(key: string): unknown {
    return this.values.get(key);
  }

  set(key: string, value: unknown): void {
    this.values.set(key, value);
  }

  delete(key: string): boolean {
    return this.values.delete(key);
  }

  exists(key: string): boolean {
    return this.values.has(key);
  }

  keys(): string[] {
    return [...this.values.keys()];
  }
}

/** The protocol journal: NDJSON records in wire order (seq, key, digest, op, generation). */
export class Journal {
  private list: JournalEntry[] = [];
  private readonly path: string | null;

  /**
   * @param opts.path an NDJSON file to append to and read back from; in
   *   memory when omitted
   */
  constructor(opts: { path?: string } = {}) {
    this.path = opts.path ?? null;
    if (this.path) this.list = readJournal(this.path);
  }

  get lastSeq(): number {
    return this.list.length ? this.list[this.list.length - 1]!.seq : 0;
  }

  get generation(): number {
    const marker = [...this.list].reverse().find((e) => e.op === "generation");
    if (marker) return marker.generation;
    const latest = [...this.list].reverse().find((e) => e.generation);
    return latest ? latest.generation : 1;
  }

  entries(since = 0): JournalEntry[] {
    return this.list.filter((e) => e.seq > since);
  }

  all(): JournalEntry[] {
    return [...this.list];
  }

  /** Appends a record; seq is assigned here and generation defaults to the current epoch. */
  append(entry: {
    op: JournalOp;
    key?: string | null;
    digest?: string | null;
    generation?: number;
  }): JournalEntry {
    const record: JournalEntry = {
      seq: this.lastSeq + 1,
      key: entry.key ?? null,
      digest: entry.digest ?? null,
      op: entry.op,
      generation: entry.generation ?? this.generation,
    };
    this.list.push(record);
    if (this.path) appendJournalLine(this.path, record);
    return record;
  }

  /** A generation bump: appends a generation marker for the next epoch. */
  bumpGeneration(generation?: number): JournalEntry {
    const next = generation ?? this.generation + 1;
    return this.append({ op: "generation", generation: next });
  }
}

function readJournal(path: string): JournalEntry[] {
  return readJournalFile(path);
}

function readJournalFile(path: string): JournalEntry[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as JournalEntry);
}

/** Strip trailing "/" characters (a linear scan — no backtracking regex). */
export function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

/** The filesystem adapter: each key's JSON value at objects/<encoded key>.json. */
export class FileSystemAdapter implements KVAdapter {
  readonly root: string;

  constructor(root: string) {
    this.root = stripTrailingSlashes(root);
    mkdirSync(join(this.root, "objects"), { recursive: true });
  }

  private pathOf(key: string): string {
    return join(this.root, "objects", `${encodeURIComponent(key)}.json`);
  }

  get(key: string): unknown {
    const path = this.pathOf(key);
    if (!existsSync(path)) return undefined;
    return JSON.parse(readFileSync(path, "utf8"));
  }

  set(key: string, value: unknown): void {
    const path = this.pathOf(key);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(value), "utf8");
  }

  delete(key: string): boolean {
    const path = this.pathOf(key);
    if (!existsSync(path)) return false;
    unlinkSync(path);
    return true;
  }

  exists(key: string): boolean {
    return existsSync(this.pathOf(key));
  }

  keys(): string[] {
    const dir = join(this.root, "objects");
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => decodeURIComponent(name.slice(0, -".json".length)))
      .sort(compareCodePoints);
  }
}

function appendJournalLine(path: string, record: JournalEntry): void {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(record)}\n`, "utf8");
}

/**
 * The store protocol over a KV adapter: revisions, conditional operations,
 * tombstones and generation epochs, replayed from the journal on open.
 */
export class ProtocolStore {
  readonly adapter: KVAdapter;
  readonly journal: Journal;
  private readonly digestFn: (value: unknown) => string;
  private state = new Map<string, Revision>();
  private currentGeneration = 1;

  constructor(adapter: KVAdapter = new MemoryAdapter(), journal: Journal = new Journal(), digestFn: (value: unknown) => string = digestOf) {
    this.adapter = adapter;
    this.journal = journal;
    this.digestFn = digestFn;
    this.replay();
  }

  get generation(): number {
    return this.currentGeneration;
  }

  keys(): string[] {
    return this.adapter.keys();
  }

  exist(key: string): boolean {
    return this.adapter.exists(key);
  }

  /**
   * Read a key's value. With `ifChanged` (the digest the caller already
   * holds), answers undefined when the stored digest equals it.
   */
  get(key: string, opts: { ifChanged?: string | null } = {}): unknown {
    const ifChanged = opts.ifChanged ?? null;
    if (ifChanged && this.digest(key) === ifChanged) return undefined;
    return this.adapter.get(key);
  }

  /** Store a value; records its digest and next revision; journals the put. */
  put(key: string, value: unknown): Revision {
    const digest = this.digestFn(value);
    this.adapter.set(key, value);
    this.journal.append({ op: "put", key, digest, generation: this.currentGeneration });
    return this.record(key, digest);
  }

  /**
   * Store a value only while the stored digest is `digest` (null means the
   * key must not exist). Raises ConflictError otherwise.
   */
  putIfUnchanged(key: string, value: unknown, digest: string | null): Revision {
    const stored = this.digest(key);
    if (stored !== digest) {
      throw new ConflictError(
        `digest conflict for ${JSON.stringify(key)}: expected ${JSON.stringify(digest)}, stored ${JSON.stringify(stored)}`,
      );
    }
    return this.put(key, value);
  }

  /** Delete a key; journals a tombstone and advances the key's revision. */
  delete(key: string): Revision {
    this.adapter.delete(key);
    this.journal.append({ op: "delete", key, digest: null, generation: this.currentGeneration });
    return this.record(key, null);
  }

  /** The key's current revision stamp, or undefined when never written. */
  revision(key: string): Revision | undefined {
    return this.state.get(key);
  }

  /** The key's current digest, or null when absent/never written. */
  digest(key: string): string | null {
    return this.state.get(key)?.digest ?? null;
  }

  /** Every journal record after `since` (exclusive), in seq order. */
  journalEntries(since = 0): JournalEntry[] {
    return this.journal.entries(since);
  }

  /** A generation bump: the epoch moves to the next generation with a journal marker. */
  bumpGeneration(): JournalEntry {
    this.currentGeneration += 1;
    return this.journal.bumpGeneration(this.currentGeneration);
  }

  private replay(): void {
    const revisions = new Map<string, number>();
    for (const entry of this.journal.all()) {
      if (entry.op === "generation") {
        if (entry.generation) this.currentGeneration = entry.generation;
        continue;
      }
      if (entry.key === null) continue;
      revisions.set(entry.key, (revisions.get(entry.key) ?? 0) + 1);
      this.state.set(entry.key, {
        digest: entry.op === "put" ? entry.digest : null,
        revision: revisions.get(entry.key)!,
      });
    }
  }

  private record(key: string, digest: string | null): Revision {
    const revision: Revision = {
      digest,
      revision: (this.state.get(key)?.revision ?? 0) + 1,
    };
    this.state.set(key, revision);
    return revision;
  }
}
