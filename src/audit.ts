import { appendFile, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { canonicalize, sha256 } from "./canonical.js";

export interface AuditEvent {
  timestamp: string;
  type: string;
  planId?: string;
  operationId?: string;
  details?: Record<string, unknown>;
  previousHash: string;
  hash: string;
}

export class AuditLog {
  readonly file: string;
  private tailHash = "GENESIS";
  private initialized = false;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "audit.jsonl");
  }

  private async init(): Promise<void> {
    if (this.initialized) return;
    await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    try {
      const text = await readFile(this.file, "utf8");
      const lines = text.trim().split("\n").filter(Boolean);
      if (lines.length) this.tailHash = (JSON.parse(lines.at(-1)!) as AuditEvent).hash;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    this.initialized = true;
  }

  async append(input: Omit<AuditEvent, "timestamp" | "previousHash" | "hash">): Promise<AuditEvent> {
    await this.init();
    const lock = `${this.file}.lock`;
    try {
      await mkdir(lock);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("Audit log is busy; refusing operation");
      throw error;
    }
    try {
      try {
        const current = (await readFile(this.file, "utf8")).trim().split("\n").filter(Boolean);
        this.tailHash = current.length ? (JSON.parse(current.at(-1)!) as AuditEvent).hash : "GENESIS";
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        this.tailHash = "GENESIS";
      }
      const base = { timestamp: new Date().toISOString(), ...input, previousHash: this.tailHash };
      const event: AuditEvent = { ...base, hash: sha256(base) };
      await appendFile(this.file, `${canonicalize(event)}\n`, { encoding: "utf8", mode: 0o600 });
      this.tailHash = event.hash;
      return event;
    } finally {
      await rm(lock, { recursive: true, force: true });
    }
  }

  async verify(): Promise<{ ok: boolean; count: number; error?: string }> {
    await this.init();
    let text: string;
    try { text = await readFile(this.file, "utf8"); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ok: true, count: 0 };
      throw error;
    }
    let previousHash = "GENESIS";
    const lines = text.trim().split("\n").filter(Boolean);
    for (let i = 0; i < lines.length; i += 1) {
      const event = JSON.parse(lines[i]!) as AuditEvent;
      const { hash, ...base } = event;
      if (event.previousHash !== previousHash || sha256(base) !== hash) {
        return { ok: false, count: i, error: `Audit chain mismatch at line ${i + 1}` };
      }
      previousHash = hash;
    }
    return { ok: true, count: lines.length };
  }
}
