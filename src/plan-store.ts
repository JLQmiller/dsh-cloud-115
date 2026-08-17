import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { canonicalize, sha256 } from "./canonical.js";
import type { Operation, Plan } from "./types.js";

export interface PlanStoreOptions {
  dataDir: string;
  planTtlMs: number;
  approvalTtlMs: number;
  maxOperations: number;
  now?: () => Date;
}

export class PlanStore {
  private readonly plansDir: string;
  private readonly now: () => Date;

  constructor(private readonly options: PlanStoreOptions) {
    this.plansDir = path.join(options.dataDir, "plans");
    this.now = options.now ?? (() => new Date());
  }

  private file(id: string): string {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Invalid plan id");
    return path.join(this.plansDir, `${id}.json`);
  }

  private async save(plan: Plan): Promise<void> {
    await mkdir(this.plansDir, { recursive: true, mode: 0o700 });
    const target = this.file(plan.id);
    const temporary = `${target}.${process.pid}.tmp`;
    await writeFile(temporary, `${canonicalize(plan)}\n`, { encoding: "utf8", mode: 0o600 });
    await rename(temporary, target);
  }

  private async withLock<T>(id: string, callback: () => Promise<T>): Promise<T> {
    await mkdir(this.plansDir, { recursive: true, mode: 0o700 });
    const lock = `${this.file(id)}.lock`;
    try {
      await mkdir(lock);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("Plan is busy; retry after checking its status");
      throw error;
    }
    try { return await callback(); } finally { await rm(lock, { recursive: true, force: true }); }
  }

  private assertIntegrity(plan: Plan): void {
    if (sha256({ id: plan.id, operations: plan.operations }) !== plan.digest) {
      throw new Error("Plan integrity check failed");
    }
  }

  async create(operations: Omit<Operation, "id">[]): Promise<Plan> {
    if (!operations.length) throw new Error("A plan must contain at least one operation");
    if (operations.length > this.options.maxOperations) throw new Error(`A plan may contain at most ${this.options.maxOperations} operations`);
    const created = this.now();
    const id = randomUUID();
    const normalized = operations.map((operation) => ({ ...operation, id: randomUUID() }));
    const digest = sha256({ id, operations: normalized });
    const plan: Plan = {
      id,
      digest,
      status: "PLAN_READY",
      createdAt: created.toISOString(),
      expiresAt: new Date(created.getTime() + this.options.planTtlMs).toISOString(),
      operations: normalized,
    };
    await this.save(plan);
    return plan;
  }

  async get(id: string): Promise<Plan> {
    const plan = JSON.parse(await readFile(this.file(id), "utf8")) as Plan;
    this.assertIntegrity(plan);
    if (plan.status === "PLAN_READY" && this.now().getTime() > Date.parse(plan.expiresAt)) {
      plan.status = "EXPIRED";
      await this.save(plan);
    }
    return plan;
  }

  async approve(id: string, expectedDigest: string): Promise<{ plan: Plan; token: string }> {
    return this.withLock(id, async () => {
      const plan = await this.get(id);
      if (plan.status !== "PLAN_READY") throw new Error(`Plan is not approvable: ${plan.status}`);
      if (plan.digest !== expectedDigest) throw new Error("Plan digest mismatch; review the current plan again");
      const token = randomBytes(32).toString("base64url");
      const approved = this.now();
      plan.status = "APPROVED";
      plan.approvedAt = approved.toISOString();
      plan.approvalExpiresAt = new Date(approved.getTime() + this.options.approvalTtlMs).toISOString();
      plan.approvalTokenHash = sha256(token);
      await this.save(plan);
      return { plan, token };
    });
  }

  async claim(id: string, token: string): Promise<Plan> {
    return this.withLock(id, async () => {
      const plan = await this.get(id);
      if (plan.status !== "APPROVED") throw new Error(`Plan is not executable: ${plan.status}`);
      if (!plan.approvalExpiresAt || this.now().getTime() > Date.parse(plan.approvalExpiresAt)) {
        throw new Error("Approval token expired");
      }
      const actual = Buffer.from(sha256(token));
      const expected = Buffer.from(plan.approvalTokenHash ?? "");
      if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error("Invalid approval token");
      plan.status = "EXECUTING";
      plan.tokenUsedAt = this.now().toISOString();
      delete plan.approvalTokenHash;
      await this.save(plan);
      return plan;
    });
  }

  async finish(plan: Plan): Promise<void> {
    if (!["SUCCEEDED", "PARTIAL_FAILED", "FAILED"].includes(plan.status)) throw new Error("Invalid terminal plan status");
    await this.save(plan);
  }
}
