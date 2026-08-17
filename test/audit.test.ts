import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AuditLog } from "../src/audit.js";

test("audit hash chain verifies and detects tampering", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dsh115-audit-"));
  const audit = new AuditLog(dataDir);
  await audit.append({ type: "PLAN_CREATED", planId: "p1" });
  await audit.append({ type: "PLAN_APPROVED", planId: "p1" });
  assert.deepEqual(await audit.verify(), { ok: true, count: 2 });

  const text = await readFile(audit.file, "utf8");
  await writeFile(audit.file, text.replace("PLAN_CREATED", "PLAN_CHANGED"));
  const result = await new AuditLog(dataDir).verify();
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /line 1/);
});
