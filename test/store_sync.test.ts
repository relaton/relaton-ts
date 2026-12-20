import { describe, expect, it } from "vitest";
import { ProtocolStore, RemoteAdapter, Sync, type SyncState } from "../src/store/index.js";
import { storeServer } from "./store_server.js";

// The sync client (relaton-ts#28, mirroring Relaton::Store::Sync): journal
// tailing in both directions under the derivation law — digest-conditional
// last-write-wins within a generation, wholesale adoption across a
// generation mismatch.

function setup(): {
  local: ProtocolStore;
  remoteStore: ProtocolStore;
  state: SyncState;
  sync: Sync;
} {
  const local = new ProtocolStore();
  const remoteStore = new ProtocolStore();
  const remote = new RemoteAdapter({ base: "https://api.test", fetchImpl: storeServer(remoteStore) });
  const state: SyncState = {};
  const sync = new Sync(local, remote, state);
  return { local, remoteStore, state, sync };
}

describe("Sync", () => {
  describe("#pull", () => {
    it("adopts the first generation wholesale: every listed key lands locally", async () => {
      const { local, remoteStore, state, sync } = setup();
      remoteStore.put("A", { t: 1 });
      remoteStore.put("B", { t: 2 });

      const report = await sync.pull();

      expect(report.full).toBe(true);
      expect(report.applied).toBe(2);
      expect(local.get("A")).toEqual({ t: 1 });
      expect(local.get("B")).toEqual({ t: 2 });
      expect(state.remote_generation).toBe(1);
      expect(state.remote_seq).toBe(remoteStore.journal.lastSeq);
      expect(state.local_seq).toBe(local.journal.lastSeq);
    });

    it("is a no-op when nothing moved since the last pull", async () => {
      const { remoteStore, sync } = setup();
      remoteStore.put("A", { t: 1 });
      await sync.pull();

      const report = await sync.pull();
      expect(report.full).toBe(false);
      expect(report.applied).toBe(0);
    });

    it("applies journal puts and deletes incrementally within the generation", async () => {
      const { local, remoteStore, sync } = setup();
      remoteStore.put("A", { t: 1 });
      remoteStore.put("B", { t: 2 });
      await sync.pull();

      remoteStore.put("A", { t: 10 });
      remoteStore.delete("B");
      const report = await sync.pull();

      expect(report.full).toBe(false);
      expect(report.applied).toBe(1);
      expect(report.deleted).toBe(1);
      expect(local.get("A")).toEqual({ t: 10 });
      expect(local.exist("B")).toBe(false);
    });

    it("skips a remote put whose digest is the digest the local store holds", async () => {
      const { local, remoteStore, sync } = setup();
      remoteStore.put("A", { t: 1 });
      await sync.pull();

      remoteStore.put("A", { t: 1 });
      const report = await sync.pull();

      expect(report.applied).toBe(0);
      expect(report.skipped).toBe(1);
      expect(local.get("A")).toEqual({ t: 1 });
    });

    it("adopts a new generation wholesale and reconciles ghosts", async () => {
      const { local, remoteStore, state, sync } = setup();
      remoteStore.put("A", { t: 1 });
      remoteStore.put("B", { t: 2 });
      await sync.pull();

      remoteStore.delete("B");
      remoteStore.bumpGeneration();
      remoteStore.put("C", { t: 3 });
      const report = await sync.pull();

      expect(report.full).toBe(true);
      expect(state.remote_generation).toBe(2);
      expect(local.exist("B")).toBe(false);
      expect(local.get("C")).toEqual({ t: 3 });
      expect(local.get("A")).toEqual({ t: 1 });
    });

    it("deletes local keys the remote does not hold on a wholesale adoption", async () => {
      const { local, remoteStore, sync } = setup();
      remoteStore.put("A", { t: 1 });
      await sync.pull();
      local.put("LOCAL-ONLY", { t: 9 });
      remoteStore.bumpGeneration();

      const report = await sync.pull();

      expect(report.full).toBe(true);
      expect(report.deleted).toBe(1);
      expect(local.exist("LOCAL-ONLY")).toBe(false);
    });
  });

  describe("#push", () => {
    async function seeded() {
      const ctx = setup();
      ctx.remoteStore.put("A", { t: 1 });
      ctx.remoteStore.put("B", { t: 2 });
      await ctx.sync.pull();
      return ctx;
    }

    it("publishes local puts with the base digest the local change replaced", async () => {
      const { local, remoteStore, state, sync } = await seeded();
      local.put("A", { t: 10 });

      const report = await sync.push();
      expect(report.pushed).toBe(1);
      expect(remoteStore.get("A")).toEqual({ t: 10 });
      expect(state.local_seq).toBe(local.journal.lastSeq);

      const again = await sync.push();
      expect(again.pushed).toBe(0);
    });

    it("publishes a new local key", async () => {
      const { local, remoteStore, sync } = await seeded();
      local.put("C", { t: 3 });

      const report = await sync.push();
      expect(report.pushed).toBe(1);
      expect(remoteStore.get("C")).toEqual({ t: 3 });
    });

    it("publishes local deletes", async () => {
      const { local, remoteStore, sync } = await seeded();
      local.delete("B");

      const report = await sync.push();
      expect(report.pushed).toBe(1);
      expect(remoteStore.exist("B")).toBe(false);
    });

    it("lets the local write win a digest conflict (last write wins)", async () => {
      const { local, remoteStore, sync } = await seeded();
      remoteStore.put("A", { t: 20 }); // remote moved concurrently
      local.put("A", { t: 30 });

      const report = await sync.push();
      expect(report.conflicts).toBe(1);
      expect(report.pushed).toBe(1);
      expect(remoteStore.get("A")).toEqual({ t: 30 });
    });

    it("does not echo remote-applied entries back to the remote", async () => {
      const { remoteStore, sync } = await seeded();
      remoteStore.put("A", { t: 11 });
      await sync.pull();

      const report = await sync.push();
      expect(report.pushed).toBe(0);
      expect(report.conflicts).toBe(0);
    });
  });

  describe("#sync", () => {
    it("pushes then pulls: local changes land remotely and remote changes locally", async () => {
      const { local, remoteStore, sync } = setup();
      remoteStore.put("A", { t: 1 });
      await sync.sync();

      local.put("A", { t: 2 });
      remoteStore.put("B", { t: 3 });
      await sync.sync();

      expect(remoteStore.get("A")).toEqual({ t: 2 });
      expect(local.get("B")).toEqual({ t: 3 });
    });
  });
});
