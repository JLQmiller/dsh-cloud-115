import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod/v4";
import type { AppConfig } from "./config.js";
import { AuditLog } from "./audit.js";
import { PlanStore } from "./plan-store.js";
import { PlannedOperationSchema, validateOperation } from "./policy.js";
import { READ_TOOLS, type Driver, type OperationResult } from "./types.js";
import { sha256 } from "./canonical.js";

function text(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function asToolResult(value: unknown) {
  if (value && typeof value === "object" && Array.isArray((value as { content?: unknown }).content)) {
    return value as { content: Array<{ type: "text"; text: string }> };
  }
  return text(value);
}

function resultFailed(value: unknown): boolean {
  return Boolean(value && typeof value === "object" && (value as { isError?: boolean }).isError);
}

function safeError(error: unknown): string {
  return String(error)
    .replace(/https?:\/\/[^\s"']+/gi, "[redacted-url]")
    .replace(/(cookie|authorization|token)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .slice(0, 2_000);
}

export async function createServer(config: AppConfig, driver: Driver): Promise<{ server: McpServer; close: () => Promise<void> }> {
  const store = new PlanStore(config);
  const audit = new AuditLog(config.dataDir);
  const upstream = await driver.listTools();
  const available = new Map(upstream.map((tool) => [tool.name, tool]));
  const server = new McpServer({ name: "dsh-cloud-115", version: "0.1.0" });

  for (const name of READ_TOOLS) {
    const tool = available.get(name);
    if (!tool) continue;
    server.registerTool(name, {
      description: `${tool.description ?? `115driver ${name}`}. Pass the original 115driver arguments inside the arguments object. This tool is read-only at the cloud policy layer.`,
      inputSchema: { arguments: z.record(z.string(), z.unknown()).default({}) },
    }, async ({ arguments: args }) => {
      await audit.append({ type: "READ_TOOL_CALLED", details: { tool: name } });
      return asToolResult(await driver.callTool(name, args));
    });
  }

  server.registerTool("115_create_operation_plan", {
    description: "Create a dry-run plan for 115 cloud mutations. This NEVER changes remote state. Show the returned plan and digest to the user before asking them to approve locally.",
    inputSchema: { operations: z.array(PlannedOperationSchema).min(1).max(config.maxOperations) },
  }, async ({ operations }) => {
    for (const operation of operations) validateOperation(operation.tool, operation.arguments, operation.precondition);
    const plan = await store.create(operations);
    await audit.append({ type: "PLAN_CREATED", planId: plan.id, details: { digest: plan.digest, operationCount: plan.operations.length } });
    return text({
      plan,
      remoteStateChanged: false,
      approval: {
        required: true,
        command: `dsh-cloud-115 approve ${plan.id} ${plan.digest}`,
        note: "Run this command yourself after reviewing every operation. Approval expires and is single-use.",
      },
    });
  });

  server.registerTool("115_snapshot_precondition", {
    description: "Read current 115 metadata with stat and return a digest that can be bound to a move, rename, copy, or delete plan. Does not change remote state.",
    inputSchema: { statArguments: z.record(z.string(), z.unknown()) },
  }, async ({ statArguments }) => {
    if (!available.has("stat")) throw new Error("115driver did not expose stat");
    const snapshot = await driver.callTool("stat", statArguments);
    const expectedDigest = sha256(snapshot);
    await audit.append({ type: "PRECONDITION_SNAPSHOT", details: { expectedDigest } });
    return text({ statArguments, expectedDigest, snapshot });
  });

  server.registerTool("115_get_operation_plan", {
    description: "Read a previously generated plan and its current status. Does not change remote state.",
    inputSchema: { planId: z.uuid() },
  }, async ({ planId }) => text(await store.get(planId)));

  server.registerTool("115_execute_approved_plan", {
    description: "Execute exactly one locally approved, digest-bound plan. Requires the short-lived single-use token printed by the local approval CLI.",
    inputSchema: { planId: z.uuid(), approvalToken: z.string().min(32) },
  }, async ({ planId, approvalToken }) => {
    let plan;
    try {
      plan = await store.claim(planId, approvalToken);
      await audit.append({ type: "APPROVAL_CONSUMED", planId, details: { digest: plan.digest } });
    } catch (error) {
      await audit.append({ type: "EXECUTION_REJECTED", planId, details: { error: safeError(error) } });
      throw error;
    }

    const results: OperationResult[] = [];
    for (const operation of plan.operations) {
      const startedAt = new Date().toISOString();
      await audit.append({
        type: "OPERATION_INTENT",
        planId,
        operationId: operation.id,
        details: { tool: operation.tool, argumentDigest: sha256(operation.arguments) },
      });
      try {
        validateOperation(operation.tool, operation.arguments, operation.precondition);
        if (operation.precondition) {
          const current = await driver.callTool("stat", operation.precondition.statArguments);
          if (sha256(current) !== operation.precondition.expectedDigest) {
            throw new Error("Remote metadata changed after planning; create and approve a new plan");
          }
        }
        if (!available.has(operation.tool)) throw new Error(`115driver did not expose required tool: ${operation.tool}`);
        const result = await driver.callTool(operation.tool, operation.arguments);
        if (resultFailed(result)) throw new Error(`Upstream tool returned isError: ${JSON.stringify(result)}`);
        const item: OperationResult = {
          operationId: operation.id,
          ok: true,
          startedAt,
          finishedAt: new Date().toISOString(),
          result,
        };
        results.push(item);
        await audit.append({ type: "OPERATION_RESULT", planId, operationId: operation.id, details: { ok: true } });
      } catch (error) {
        const item: OperationResult = {
          operationId: operation.id,
          ok: false,
          startedAt,
          finishedAt: new Date().toISOString(),
          error: safeError(error),
        };
        results.push(item);
        await audit.append({ type: "OPERATION_RESULT", planId, operationId: operation.id, details: { ok: false, error: safeError(error) } });
        break;
      }
    }
    plan.results = results;
    plan.status = results.length === plan.operations.length && results.every((item) => item.ok)
      ? "SUCCEEDED"
      : results.some((item) => item.ok) ? "PARTIAL_FAILED" : "FAILED";
    await store.finish(plan);
    await audit.append({ type: "EXECUTION_FINISHED", planId, details: { status: plan.status } });
    return text({
      planId,
      status: plan.status,
      results,
      rollback: "No automatic rollback was attempted. 115 has no cross-operation transaction; review partial results before creating a separate compensation plan.",
    });
  });

  return { server, close: () => driver.close() };
}

export async function serve(config: AppConfig, driver: Driver): Promise<void> {
  const { server, close } = await createServer(config, driver);
  const transport = new StdioServerTransport();
  const shutdown = async () => { await close(); process.exit(0); };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  await server.connect(transport);
}
