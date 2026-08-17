export const READ_TOOLS = [
  "getAccountInfo",
  "listDirectory",
  "stat",
  "download_file",
  "get_download_info",
  "search",
  "listOfflineTasks",
  "getShareSnap",
  "listRecycleBin",
] as const;

export const MUTATION_TOOLS = [
  "mkdir",
  "delete",
  "rename",
  "move",
  "copy",
  "upload_from_url",
  "upload_from_local",
  "addOfflineTaskURIs",
  "deleteOfflineTasks",
  "clearOfflineTasks",
  "revertRecycleBin",
] as const;

export type MutationTool = (typeof MUTATION_TOOLS)[number];
export type PlanStatus =
  | "PLAN_READY"
  | "APPROVED"
  | "EXECUTING"
  | "SUCCEEDED"
  | "PARTIAL_FAILED"
  | "FAILED"
  | "EXPIRED";

export interface Operation {
  id: string;
  tool: MutationTool;
  arguments: Record<string, unknown>;
  reason: string;
  precondition?: {
    statArguments: Record<string, unknown>;
    expectedDigest: string;
  };
}

export interface Plan {
  id: string;
  digest: string;
  status: PlanStatus;
  createdAt: string;
  expiresAt: string;
  operations: Operation[];
  approvedAt?: string;
  approvalExpiresAt?: string;
  approvalTokenHash?: string;
  tokenUsedAt?: string;
  results?: OperationResult[];
}

export interface OperationResult {
  operationId: string;
  ok: boolean;
  startedAt: string;
  finishedAt: string;
  result?: unknown;
  error?: string;
}

export interface Driver {
  listTools(): Promise<Array<{ name: string; description?: string; inputSchema?: unknown }>>;
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}
