#!/usr/bin/env node
import { AuditLog } from "./audit.js";
import { loadConfig } from "./config.js";
import { McpDriver } from "./driver.js";
import { PlanStore } from "./plan-store.js";
import { serve } from "./server.js";

async function main(): Promise<void> {
  const [command = "serve", ...args] = process.argv.slice(2);
  const config = loadConfig();

  if (command === "serve") {
    const driver = new McpDriver(config.driverCommand, config.driverArgs, config.driverEnv);
    await serve(config, driver);
    return;
  }

  if (command === "approve") {
    const [planId, digest] = args;
    if (!planId || !digest) throw new Error("Usage: dsh-cloud-115 approve <plan-id> <digest>");
    const store = new PlanStore(config);
    const audit = new AuditLog(config.dataDir);
    const { plan, token } = await store.approve(planId, digest);
    await audit.append({ type: "PLAN_APPROVED_LOCALLY", planId, details: { digest: plan.digest, approvalExpiresAt: plan.approvalExpiresAt } });
    process.stdout.write(`${JSON.stringify({ planId, digest: plan.digest, approvalToken: token, expiresAt: plan.approvalExpiresAt }, null, 2)}\n`);
    return;
  }

  if (command === "audit-verify") {
    const result = await new AuditLog(config.dataDir).verify();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (!result.ok) process.exitCode = 1;
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  process.stderr.write(`dsh-cloud-115: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
