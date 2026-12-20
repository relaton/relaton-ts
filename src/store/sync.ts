/**
 * The sync client (relaton-ts#28, mirroring `Relaton::Store::Sync` from
 * relaton#555): keeps a local ProtocolStore in step with the API's store
 * protocol, in both directions, under the derivation law.
 *
 * - Within a generation the remote journal tail is applied
 *   digest-conditionally (last-write-wins on changed digests): a remote put
 *   whose digest equals the local digest is a no-op (the conditional GET
 *   answers 304), a differing digest is fetched and stored, and a remote
 *   delete removes the local key unless it is already gone.
 * - Across a generation mismatch (the local store holds another epoch, or a
 *   generation marker arrives with a new epoch) the corrected generation is
 *   adopted wholesale: the remote key listing replaces the local key set
 *   (locals the listing does not name are ghosts and are deleted), every
 *   differing digest is fetched, and no record is merged across epochs.
 * - Local changes push as digest-conditional writes based on the digest the
 *   local change replaced. A 412 (ConflictError) means the remote moved
 *   concurrently; the local write wins (last write wins) and the push
 *   retries once against the current remote digest.
 */
import { ConflictError, type JournalEntry, type ProtocolStore } from "./protocol.js";
import type { RemoteAdapter } from "./remote_adapter.js";

/** The sync cursors — a plain object the caller may persist. */
export interface SyncState {
  remote_generation?: number;
  remote_seq?: number;
  local_seq?: number;
}

export interface PullReport {
  full: boolean;
  applied: number;
  deleted: number;
  skipped: number;
}

export interface PushReport {
  pushed: number;
  conflicts: number;
  skipped: number;
}

export class Sync {
  readonly local: ProtocolStore;
  readonly remote: RemoteAdapter;
  readonly state: SyncState;

  constructor(local: ProtocolStore, remote: RemoteAdapter, state: SyncState = {}) {
    this.local = local;
    this.remote = remote;
    this.state = state;
  }

  /** Push local changes, then pull the remote journal. */
  async sync(): Promise<{ push: PushReport; pull: PullReport }> {
    const push = await this.push();
    const pull = await this.pull();
    return { push, pull };
  }

  /** Remote -> local. */
  async pull(): Promise<PullReport> {
    const report: PullReport = { full: false, applied: 0, deleted: 0, skipped: 0 };
    const beforeSeq = this.local.journal.lastSeq;
    const remoteState = await this.remote.state();
    if (this.state.remote_generation !== remoteState.generation) {
      return this.adoptGeneration(report, remoteState.generation, remoteState.head_seq, beforeSeq);
    }

    const entries = await this.remote.journal(this.state.remote_seq ?? 0);
    for (const entry of entries) {
      if (entry.op === "generation") {
        if (entry.generation === this.state.remote_generation) continue;
        return this.adoptGeneration(report, entry.generation, await this.remote.headSeq(), beforeSeq);
      }
      await this.apply(entry, report);
      this.state.remote_seq = entry.seq;
    }
    this.advanceLocalSeq(beforeSeq);
    return report;
  }

  /** Local -> remote. */
  async push(): Promise<PushReport> {
    const report: PushReport = { pushed: 0, conflicts: 0, skipped: 0 };
    const since = this.state.local_seq ?? 0;
    const entries = this.local.journalEntries(since);
    if (!entries.length) return report;

    const baselines = this.localBaselines(since);
    const latest = new Map<string, JournalEntry>();
    for (const entry of entries) {
      if (entry.op === "generation" || entry.key === null) continue;
      latest.set(entry.key, entry);
    }
    const ordered = [...latest.values()].sort((a, b) => a.seq - b.seq);
    for (const entry of ordered) {
      const key = entry.key as string;
      const base = baselines.get(key) ?? null;
      if (entry.op === "put") await this.pushPut(key, base, report);
      else await this.pushDelete(key, base, report);
    }
    this.state.local_seq = Math.max(this.state.local_seq ?? 0, entries[entries.length - 1]!.seq);
    return report;
  }

  private async apply(entry: JournalEntry, report: PullReport): Promise<void> {
    if (entry.op === "put") await this.applyPut(entry, report);
    else if (entry.op === "delete") this.applyDelete(entry, report);
  }

  private async applyPut(entry: JournalEntry, report: PullReport): Promise<void> {
    const key = entry.key as string;
    const localDigest = this.local.digest(key);
    if (localDigest === entry.digest) {
      report.skipped += 1;
      return;
    }
    const value = await this.remote.get(key, { ifChanged: localDigest });
    if (value === undefined) {
      report.skipped += 1;
    } else {
      this.local.put(key, value);
      report.applied += 1;
    }
  }

  private applyDelete(entry: JournalEntry, report: PullReport): void {
    const key = entry.key as string;
    if (this.local.digest(key) === null && !this.local.exist(key)) {
      report.skipped += 1;
    } else {
      this.local.delete(key);
      report.deleted += 1;
    }
  }

  /** Adopt the corrected generation wholesale: the listing is the truth. */
  private async adoptGeneration(
    report: PullReport,
    generation: number,
    headSeq: number,
    beforeSeq: number,
  ): Promise<PullReport> {
    report.full = true;
    const listing = await this.remote.keyDigests();
    const seen = new Set<string>();
    for (const item of listing) {
      seen.add(item.key);
      const localDigest = this.local.digest(item.key);
      if (item.digest && localDigest === item.digest) continue;
      const value = await this.remote.get(item.key, { ifChanged: localDigest });
      if (value === undefined) continue;
      this.local.put(item.key, value);
      report.applied += 1;
    }
    for (const key of this.local.keys()) {
      if (seen.has(key)) continue;
      this.local.delete(key);
      report.deleted += 1;
    }
    this.state.remote_generation = generation;
    this.state.remote_seq = headSeq;
    this.advanceLocalSeq(beforeSeq);
    return report;
  }

  /** The journal entries a pull wrote are remote mirrors — do not push them back. */
  private advanceLocalSeq(beforeSeq: number): void {
    if ((this.state.local_seq ?? 0) < beforeSeq) return;
    this.state.local_seq = this.local.journal.lastSeq;
  }

  /** The digest each key held before the pushed journal range. */
  private localBaselines(seq: number): Map<string, string | null> {
    const base = new Map<string, string | null>();
    for (const entry of this.local.journal.all()) {
      if (entry.seq > seq) break;
      if (entry.op === "generation" || entry.key === null) continue;
      base.set(entry.key, entry.op === "put" ? entry.digest : null);
    }
    return base;
  }

  private async pushPut(key: string, base: string | null, report: PushReport): Promise<void> {
    if (!this.local.exist(key)) {
      report.skipped += 1;
      return;
    }
    const value = this.local.get(key);
    try {
      await this.remote.putIfUnchanged(key, value, base);
      report.pushed += 1;
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      report.conflicts += 1;
      await this.retryPut(key, value, report);
    }
  }

  private async retryPut(key: string, value: unknown, report: PushReport): Promise<void> {
    const current = await this.remote.digest(key);
    try {
      await this.remote.putIfUnchanged(key, value, current);
      report.pushed += 1;
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      report.skipped += 1;
    }
  }

  private async pushDelete(key: string, base: string | null, report: PushReport): Promise<void> {
    try {
      if (await this.remote.delete(key, { ifMatch: base })) report.pushed += 1;
      else report.skipped += 1;
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      report.conflicts += 1;
    }
  }
}
