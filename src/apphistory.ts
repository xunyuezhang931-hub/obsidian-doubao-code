import { execFile } from "child_process";

export interface AppSession {
  session_id: string;
  title: string;
  updated_at: string;
}

export interface AppTranscriptTurn {
  query: string;
  response: string;
}

function run(
  cliPath: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeout: number
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      cliPath,
      args,
      { env, timeout, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(String(stderr || err.message || err)));
          return;
        }
        resolve({ stdout: String(stdout), stderr: String(stderr ?? "") });
      }
    );
  });
}

/** Read the account-level conversation list (same list as the Doubao app). */
export async function listAppSessions(
  cliPath: string,
  env: NodeJS.ProcessEnv
): Promise<AppSession[]> {
  const { stdout } = await run(cliPath, ["--list", "--all", "--json"], env, 90000);
  const lines = stdout.split("\n");
  const line = lines.find((l) => l.includes('"type":"result"'));
  if (!line) throw new Error("无法解析豆包历史列表");
  const parsed = JSON.parse(line);
  const sessions = parsed?.result?.sessions;
  return Array.isArray(sessions) ? (sessions as AppSession[]) : [];
}

/** Export one app conversation's full transcript (read-only). */
export async function exportAppSession(
  cliPath: string,
  env: NodeJS.ProcessEnv,
  sessionId: string
): Promise<AppTranscriptTurn[]> {
  const { stdout } = await run(cliPath, ["--export", sessionId], env, 90000);
  const text = stdout.trim();
  const start = text.indexOf("[");
  if (start < 0) throw new Error("无法解析对话内容");
  const data = JSON.parse(text.slice(start));
  return Array.isArray(data) ? (data as AppTranscriptTurn[]) : [];
}
