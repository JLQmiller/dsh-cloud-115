import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Driver } from "./types.js";

export class McpDriver implements Driver {
  private readonly client = new Client({ name: "dsh-cloud-115-proxy", version: "0.1.0" });
  private readonly transport: StdioClientTransport;
  private connected = false;

  constructor(command: string, args: string[], env: Record<string, string>) {
    const safeParentEnv = Object.fromEntries(
      ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "SHELL"].flatMap((key) => process.env[key] ? [[key, process.env[key]!]] : []),
    );
    this.transport = new StdioClientTransport({
      command,
      args,
      env: { ...safeParentEnv, ...env },
      stderr: "inherit",
    });
  }

  private async connect(): Promise<void> {
    if (this.connected) return;
    await this.client.connect(this.transport);
    this.connected = true;
  }

  async listTools(): Promise<Array<{ name: string; description?: string; inputSchema?: unknown }>> {
    await this.connect();
    const result = await this.client.listTools();
    return result.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    await this.connect();
    return this.client.callTool({ name, arguments: args });
  }

  async close(): Promise<void> {
    if (this.connected) await this.client.close();
    this.connected = false;
  }
}
