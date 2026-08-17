import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PlanStore } from "../src/plan-store.js";

async function fixture(now = new Date("2026-08-16T00:00:00.000Z")) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dsh115-plan-"));
  let clock = now;
  const store = new PlanStore({
    dataDir,
    planTtlMs: 15 * 60_000,
    approvalTtlMs: 5 * 60_000,
    maxOperations: 100,
    now: () => clock,
  });
  return { dataDir, store, setNow: (value: Date) => { clock = value; } };
}

const operation = {
  tool: "move" as const,
  arguments: { file_id: "1", parent_id: "2" },
  reason: "归档到目标目录",
  precondition: { statArguments: { file_id: "1" }, expectedDigest: "a".repeat(64) },
};

test("plan requires a digest-matching local approval and token is single-use", async () => {
  const { store } = await fixture();
  const plan = await store.create([operation]);
  await assert.rejects(store.approve(plan.id, "wrong"), /digest mismatch/);
  const approved = await store.approve(plan.id, plan.digest);
  await assert.rejects(store.claim(plan.id, "wrong-token-that-is-definitely-long-enough"), /Invalid approval token/);
  const claimed = await store.claim(plan.id, approved.token);
  assert.equal(claimed.status, "EXECUTING");
  await assert.rejects(store.claim(plan.id, approved.token), /not executable/);
});

test("expired plan cannot be approved", async () => {
  const { store, setNow } = await fixture();
  const plan = await store.create([operation]);
  setNow(new Date("2026-08-16T00:16:00.000Z"));
  await assert.rejects(store.approve(plan.id, plan.digest), /EXPIRED/);
});

test("expired approval token cannot execute", async () => {
  const { store, setNow } = await fixture();
  const plan = await store.create([operation]);
  const { token } = await store.approve(plan.id, plan.digest);
  setNow(new Date("2026-08-16T00:06:00.000Z"));
  await assert.rejects(store.claim(plan.id, token), /expired/);
});

test("tampered persisted operations fail integrity check", async () => {
  const { dataDir, store } = await fixture();
  const plan = await store.create([operation]);
  const file = path.join(dataDir, "plans", `${plan.id}.json`);
  const persisted = JSON.parse(await readFile(file, "utf8"));
  persisted.operations[0].arguments.parent_id = "attacker-target";
  await writeFile(file, JSON.stringify(persisted));
  await assert.rejects(store.get(plan.id), /integrity/);
});

test("operation count is bounded", async () => {
  const { dataDir } = await fixture();
  const store = new PlanStore({ dataDir, planTtlMs: 1, approvalTtlMs: 1, maxOperations: 1 });
  await assert.rejects(store.create([operation, operation]), /at most 1/);
});
