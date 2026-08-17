import path from "node:path";
import os from "node:os";

export interface AppConfig {
  dataDir: string;
  planTtlMs: number;
  approvalTtlMs: number;
  maxOperations: number;
  driverCommand: string;
  driverArgs: string[];
  driverEnv: Record<string, string>;
}

function positiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`Expected a positive integer, got: ${value}`);
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const dataDir = path.resolve(env.DSH_CLOUD_115_DATA_DIR ?? path.join(os.homedir(), ".dsh-cloud-115"));
  const configPath = path.resolve(env.DRIVER115_CONFIG ?? path.join(os.homedir(), ".115driver", "config.toml"));
  const localRoot = path.resolve(env.DSH_CLOUD_115_LOCAL_ROOT ?? path.join(os.homedir(), "Downloads", "dsh-cloud-115"));
  const profile = env.DRIVER115_PROFILE ?? "main";
  const driverArgs = env.DSH_CLOUD_115_DRIVER_ARGS
    ? JSON.parse(env.DSH_CLOUD_115_DRIVER_ARGS) as string[]
    : ["--profile", profile, "--config", configPath, "--local-root", localRoot, "--allow-destructive-tools"];

  return {
    dataDir,
    planTtlMs: positiveInt(env.DSH_CLOUD_115_PLAN_TTL_MS, 15 * 60_000),
    approvalTtlMs: positiveInt(env.DSH_CLOUD_115_APPROVAL_TTL_MS, 5 * 60_000),
    maxOperations: positiveInt(env.DSH_CLOUD_115_MAX_OPERATIONS, 100),
    driverCommand: env.DSH_CLOUD_115_DRIVER_COMMAND ?? "mcp",
    driverArgs,
    driverEnv: env.DRIVER115_CONFIG ? { DRIVER115_CONFIG: configPath } : {},
  };
}
