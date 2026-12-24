import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/** Locate the Doubao CLI executable. */
export function resolveDoubaoPath(configured?: string): string {
  const raw = (configured ?? "").trim();
  if (raw) {
    if (raw === "~") return os.homedir();
    if (raw.startsWith("~/")) return path.join(os.homedir(), raw.slice(2));
    return raw;
  }
  const home = os.homedir();
  const candidates = [
    path.join(home, ".npm-global", "bin", "doubao"),
    "/opt/homebrew/bin/doubao",
    "/usr/local/bin/doubao",
    path.join(home, ".local", "bin", "doubao"),
    path.join(home, "bin", "doubao"),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* ignore */
    }
  }
  return "doubao";
}

/** Build an env whose PATH also covers common Node locations (Finder-launched apps have a minimal PATH). */
export function buildEnv(cliPath: string): NodeJS.ProcessEnv {
  const home = os.homedir();
  const parts = [
    path.dirname(cliPath),
    path.join(home, ".npm-global", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
    process.env.PATH ?? "",
  ];
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const part of parts.join(":").split(":")) {
    if (!part || seen.has(part)) continue;
    seen.add(part);
    merged.push(part);
  }
  return { ...process.env, PATH: merged.join(":") };
}

export function parseExtraArgs(input: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input))) {
    out.push(m[1] ?? m[2] ?? m[3] ?? "");
  }
  return out;
}
