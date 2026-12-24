import { ChildProcessWithoutNullStreams, spawn } from "child_process";
import * as readline from "readline";

/** Minimal Agent Client Protocol (ACP v1) client over stdio. */

export interface AcpClientInfo {
  name: string;
  version: string;
}

export interface AcpInitResult {
  protocolVersion: number;
  agentInfo?: { name?: string; version?: string };
  agentCapabilities?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface AcpHandlers {
  onNotification?: (method: string, params: any) => void;
  onRequest?: (method: string, params: any) => Promise<any>;
  onStderr?: (text: string) => void;
  onExit?: (code: number | null, signal: string | null) => void;
}

interface Pending {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
}

export interface AcpSpawnOptions {
  command: string;
  args?: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  clientInfo: AcpClientInfo;
}

export class AcpClient {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private stopping = false;
  private initResult: AcpInitResult | null = null;

  constructor(
    private readonly spawnOptions: AcpSpawnOptions,
    private readonly handlers: AcpHandlers = {}
  ) {}

  get isRunning(): boolean {
    return !!this.proc && this.proc.exitCode === null && !this.proc.killed;
  }

  get initializeResult(): AcpInitResult | null {
    return this.initResult;
  }

  async start(): Promise<AcpInitResult> {
    if (this.initResult) return this.initResult;
    if (this.proc) throw new Error("Doubao CLI 进程已在运行中");

    const { command, args = [], cwd, env, clientInfo } = this.spawnOptions;
    const proc = spawn(command, args, {
      cwd,
      env: env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc = proc;

    proc.on("error", (err: Error) => {
      this.failAll(new Error(`无法启动 Doubao CLI：${err.message}`));
      if (this.proc === proc) this.proc = null;
      this.handlers.onExit?.(-1, null);
    });

    proc.on("exit", (code, signal) => {
      const wasStopping = this.stopping;
      if (this.proc === proc) this.proc = null;
      this.failAll(new Error(`Doubao CLI 进程已退出（code=${code ?? "null"}）`));
      if (!wasStopping) this.handlers.onExit?.(code, signal);
    });

    proc.stderr.on("data", (data: Buffer) => {
      this.handlers.onStderr?.(data.toString());
    });

    this.rl = readline.createInterface({ input: proc.stdout });
    this.rl.on("line", (line) => this.handleLine(line));

    const result = (await this.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo,
    })) as AcpInitResult;

    this.initResult = result;
    return result;
  }

  request<T = any>(method: string, params: any): Promise<T> {
    const proc = this.proc;
    if (!proc || !proc.stdin.writable) {
      return Promise.reject(new Error("Doubao CLI 未运行"));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      } catch (err) {
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  notify(method: string, params: any): void {
    const proc = this.proc;
    if (!proc || !proc.stdin.writable) return;
    try {
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
    } catch {
      /* ignore */
    }
  }

  newSession(cwd: string): Promise<{ sessionId: string; modes?: any; configOptions?: any[] }> {
    return this.request("session/new", { cwd, mcpServers: [] });
  }

  loadSession(sessionId: string, cwd: string): Promise<any> {
    return this.request("session/load", { sessionId, cwd, mcpServers: [] });
  }

  listSessions(cwd?: string): Promise<any> {
    return this.request("session/list", cwd ? { cwd } : {});
  }

  prompt(sessionId: string, text: string): Promise<{ stopReason?: string }> {
    return this.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text }],
    });
  }

  cancel(sessionId: string): void {
    this.notify("session/cancel", { sessionId });
  }

  setMode(sessionId: string, modeId: string): Promise<any> {
    return this.request("session/set_mode", { sessionId, modeId });
  }

  setConfigOption(sessionId: string, configId: string, value: string): Promise<any> {
    return this.request("session/set_config_option", { sessionId, configId, value });
  }

  dispose(): void {
    this.stopping = true;
    this.failAll(new Error("ACP 连接已关闭"));
    try {
      this.rl?.close();
    } catch {
      /* ignore */
    }
    this.rl = null;
    const proc = this.proc;
    this.proc = null;
    if (proc && proc.exitCode === null) {
      try {
        proc.stdin.end();
      } catch {
        /* ignore */
      }
      try {
        proc.kill("SIGTERM");
      } catch {
        /* ignore */
      }
      const timer: any = setTimeout(() => {
        try {
          if (proc.exitCode === null) proc.kill("SIGKILL");
        } catch {
          /* ignore */
        }
      }, 1500);
      timer.unref?.();
    }
  }

  private failAll(err: Error): void {
    for (const [, p] of this.pending) p.reject(err);
    this.pending.clear();
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: any;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }

    const hasId = msg.id !== undefined && msg.id !== null;
    if (hasId && !msg.method && ("result" in msg || "error" in msg)) {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        const message = typeof msg.error === "string" ? msg.error : msg.error.message || JSON.stringify(msg.error);
        pending.reject(new Error(message));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    if (hasId && msg.method) {
      void this.handleAgentRequest(msg.id, msg.method, msg.params ?? {});
      return;
    }

    if (msg.method) {
      this.handlers.onNotification?.(msg.method, msg.params ?? {});
    }
  }

  private async handleAgentRequest(id: number | string, method: string, params: any): Promise<void> {
    try {
      if (!this.handlers.onRequest) {
        throw new Error(`Unsupported client request: ${method}`);
      }
      const result = await this.handlers.onRequest(method, params);
      this.writeRaw({ jsonrpc: "2.0", id, result: result ?? null });
    } catch (err) {
      this.writeRaw({
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  private writeRaw(obj: unknown): void {
    const proc = this.proc;
    if (!proc || !proc.stdin.writable) return;
    try {
      proc.stdin.write(JSON.stringify(obj) + "\n");
    } catch {
      /* ignore */
    }
  }
}
