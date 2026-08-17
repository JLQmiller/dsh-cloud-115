import { z } from "zod/v4";
import { MUTATION_TOOLS, type MutationTool } from "./types.js";

const mutationSet = new Set<string>(MUTATION_TOOLS);
const forbidden = new Set(["cleanRecycleBin"]);

export const PlannedOperationSchema = z.object({
  tool: z.enum(MUTATION_TOOLS),
  arguments: z.record(z.string(), z.unknown()),
  reason: z.string().trim().min(1).max(500),
  precondition: z.object({
    statArguments: z.record(z.string(), z.unknown()),
    expectedDigest: z.string().regex(/^[0-9a-f]{64}$/),
  }).optional(),
});

const sourceMutationTools = new Set(["delete", "rename", "move", "copy"]);

export function validateOperation(tool: string, args: Record<string, unknown>, precondition?: { statArguments: Record<string, unknown>; expectedDigest: string }): void {
  if (forbidden.has(tool)) throw new Error(`${tool} is permanently disabled in MVP`);
  if (!mutationSet.has(tool)) throw new Error(`Unsupported mutation tool: ${tool}`);
  if (sourceMutationTools.has(tool) && !precondition) throw new Error(`${tool} requires a stat precondition snapshot`);
  const serialized = JSON.stringify(args);
  if (serialized.length > 100_000) throw new Error("Operation arguments are too large");
  if (/\u0000/.test(serialized)) throw new Error("NUL characters are not allowed");
}
