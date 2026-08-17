import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { PlanStore } from "../src/plan-store.js";
import type { AppConfig } from "../src/config.js";
import type { Driver } from "../src/types.js";

class MockDriver implements Driver {
  calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  async listTools() {
    return ["search", "stat", "move", "delete", "cleanRecycleBin"].map((name) => ({ name }));
  }
  async callTool(name: string, args: Record<string, unknown>) {
    this.calls.push({ name, args });
    if (name === "stat") return { content: [{ type: "text", text: "stable-snapshot" }] };
    return { content: [{ type: "text", text: `${name}-ok` }] };
  }
  async close() {}
}

function parseText(result: Awaited<ReturnType<Client["callTool"]>>): any {
  const block = result.content?.[0];
  if (!block || block.type !== "text") throw new Error("Expected text result");
  return JSON.parse(block.text);
}

test("server hides raw mutation tools and only executes an approved immutable plan", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dsh115-server-"));
  const config: AppConfig = {
    dataDir,
    planTtlMs: 15 * 60_000,
    approvalTtlMs: 5 * 60_000,
    maxOperations: 100,
    driverCommand: "unused",
    driverArgs: [],
    driverEnv: {},
  };
  const driver = new MockDriver();
  const { server, close } = await createServer(config, driver);
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(clientTransport);

  const names = (await client.listTools()).tools.map((tool) => tool.name);
  assert.ok(names.includes("search"));
  assert.ok(names.includes("115_create_operation_plan"));
  assert.ok(!names.includes("move"));
  assert.ok(!names.includes("delete"));
  assert.ok(!names.includes("cleanRecycleBin"));

  const snapshot = parseText(await client.callTool({
    name: "115_snapshot_precondition",
    arguments: { statArguments: { file_id: "f1" } },
  }));
  const planned = parseText(await client.callTool({
    name: "115_create_operation_plan",
    arguments: {
      operations: [{
        tool: "move",
        arguments: { file_id: "f1", parent_id: "p2" },
        reason: "test move",
        precondition: { statArguments: snapshot.statArguments, expectedDigest: snapshot.expectedDigest },
      }],
    },
  }));
  const store = new PlanStore(config);
  const { token } = await store.approve(planned.plan.id, planned.plan.digest);
  const execution = parseText(await client.callTool({
    name: "115_execute_approved_plan",
    arguments: { planId: planned.plan.id, approvalToken: token },
  }));
  assert.equal(execution.status, "SUCCEEDED");
  assert.equal(driver.calls.filter((call) => call.name === "move").length, 1);

  const replay = await client.callTool({
    name: "115_execute_approved_plan",
    arguments: { planId: planned.plan.id, approvalToken: token },
  });
  assert.equal(replay.isError, true);
  assert.equal(driver.calls.filter((call) => call.name === "move").length, 1);

  await client.close();
  await close();
});
