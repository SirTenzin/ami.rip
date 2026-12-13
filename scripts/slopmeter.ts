import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { UsageDay } from "../src/data/usage";

const run = promisify(execFile);
const noUsage = "No local token usage in the past year. Check the active account and harness data directories.";
const absent = "No usage found.";
const cursorAuth = "Cursor rejected the export. Sign in again in Cursor and retry.";

export class LocalScanError extends Error {}

export function scanFailure(error: unknown): string {
  if (error instanceof LocalScanError) return error.message;
  const { code, signal, stderr: detail } = (error ?? {}) as { code?: string | number; signal?: string; stderr?: string };
  const stderr = detail ?? "";
  if (code === "ENOENT") return "Node not found on PATH. Check node -v (use Node 22.13+).";
  if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "Scanner output exceeded the capture limit.";
  if (signal === "SIGKILL" || /heap out of memory/i.test(stderr)) return "Scanner killed or out of memory. Retry with SLOPMETER_FILE_PROCESS_CONCURRENCY=1.";
  if (/Requested provider data not found/.test(stderr)) return absent;
  if (/No usage data found/.test(stderr)) return noUsage;
  if (stderr.includes("Failed to authenticate Cursor usage export with local auth state")) return cursorAuth;
  if (/NODE_MODULE_VERSION/.test(stderr)) return "Native addon compiled for a different Node version. Reinstall dependencies with the active Node version.";
  if (/better_sqlite3|bindings file|dlopen|sharp.*module/i.test(stderr)) return "Native module unavailable. Check Node architecture and bun pm untrusted, then reinstall dependencies.";
  if (/node:sqlite|OpenCode SQLite support/i.test(stderr)) return "OpenCode requires node:sqlite. Use Node 22.13+.";
  if (/sqlite|database is locked|no such table|database disk image/i.test(stderr)) return "Cursor or OpenCode database unreadable. Check the database path and close the app before retrying.";
  if (/fetch failed|ECONN|certificate/i.test(stderr)) return "Network request failed. Check Cursor export connectivity and TLS.";
  if (code === "EACCES" || /EACCES|EPERM|operation not permitted/i.test(stderr)) return "Access denied. Check terminal permissions for Node and harness data.";
  if (/Cannot find (module|package)/i.test(stderr)) return "Scanner dependency missing. Run bun install --frozen-lockfile.";
  if (/JSON|record exceeds/i.test(stderr)) return "Scanner could not read a local log record. Check JSON format and size.";
  return `Scanner exited${typeof code === "number" ? ` (${code})` : ""}.`;
}

type LocalDay = {
  date: string;
  total: number;
  breakdown: { name: string; tokens: { total: number } }[];
};

export function parseLocal(data: { version: string; providers: { provider: string; daily: LocalDay[] }[] }, provider = "all"): UsageDay[] {
  const [source] = data.providers;
  if (data.version !== "2026-03-03" || data.providers.length !== 1 || source.provider !== provider) {
    throw new LocalScanError("Unexpected slopmeter export version or provider. Restore stock slopmeter 0.5.1.");
  }
  const seen = new Set<string>();
  return source.daily.map(({ date, total, breakdown }) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || seen.has(date) || !Number.isSafeInteger(total) || total < 0) {
      throw new LocalScanError("Invalid or duplicate date or invalid daily token total in slopmeter export.");
    }
    seen.add(date);
    const models = breakdown.map(({ name, tokens }) => {
      if (typeof name !== "string" || !name || !Number.isSafeInteger(tokens.total) || tokens.total < 0) throw new LocalScanError("Invalid model name or token total in slopmeter export.");
      return { name, total: tokens.total };
    });
    return { date, total, models };
  });
}

async function scan(provider: string, skipCursor = false) {
  const cli = join(import.meta.dir, "../node_modules/slopmeter/dist/cli.js");
  const file = await readFile(cli).catch(() => { throw new LocalScanError("Cannot read slopmeter. Run bun install --frozen-lockfile."); });
  const hash = createHash("sha256").update(file).digest("hex");
  if (hash !== "a86ee19c0c492cbfce9ff3d160b8d5d555090ed0cfdf7cb6f651d9d4b1ab14c1") {
    throw new LocalScanError("Slopmeter hash mismatch. Restore unmodified slopmeter 0.5.1.");
  }
  const dir = await mkdtemp(join(tmpdir(), "ami-usage-")).catch(() => { throw new LocalScanError("Cannot create temporary directory. Check TMPDIR."); });
  try {
    const output = join(dir, "usage.json");
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(HOME|PATH|TMPDIR|XDG_CONFIG_HOME|XDG_DATA_HOME|CLAUDE_CONFIG_DIR|CODEX_HOME|CURSOR_STATE_DB_PATH|CURSOR_CONFIG_DIR|OPENCODE_DATA_DIR|PI_CODING_AGENT_DIR|SLOPMETER_FILE_PROCESS_CONCURRENCY)$/.test(key)));
    if (skipCursor) env.CURSOR_STATE_DB_PATH = join(dir, "disabled.vscdb");
    try {
      await run("node", [cli, `--${provider}`, "--format", "json", "--output", output], {
        env: { ...env, TZ: "UTC", SLOPMETER_MAX_JSONL_RECORD_BYTES: "9999999999" },
      });
    } catch (error) {
      throw new LocalScanError(scanFailure(error));
    }
    try {
      const data = JSON.parse(await readFile(output, "utf8"));
      return parseLocal(data, provider);
    } catch (error) {
      if (error instanceof LocalScanError) throw error;
      throw new LocalScanError("Unreadable JSON or malformed breakdown in slopmeter export.");
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function localDays(preview = false) {
  const cursorPath = process.env.CURSOR_STATE_DB_PATH?.trim();
  if (cursorPath && !await access(cursorPath).then(() => true, () => false)) {
    if (!preview) throw new LocalScanError("CURSOR_STATE_DB_PATH is inaccessible. Remove the preview override before publishing.");
    console.warn("Preview only: Cursor database override unavailable. No fresh Cursor usage.");
  }
  const days = await scan("all").catch(error => {
    if (!preview || !(error instanceof LocalScanError) || error.message !== cursorAuth) throw error;
    console.warn("Preview only: Cursor rejected authentication. Retrying without Cursor; saved daily totals remain a floor. Sign in again before publishing.");
    return scan("all", true);
  });
  if (!days.some(day => day.total > 0)) throw new LocalScanError(noUsage);
  return days;
}

if (import.meta.main && process.argv.includes("--check")) {
  let found = false;
  for (const provider of ["claude", "codex", "cursor", "opencode", "pi"]) {
    try {
      const days = await scan(provider);
      const active = days.some(day => day.total > 0);
      found ||= active;
      console.log(`${provider}: ${active ? "OK" : "empty"}`);
    } catch (error) {
      const message = scanFailure(error);
      console.error(`${provider}: ${message}`);
      if (message !== absent) process.exitCode = 1;
    }
  }
  if (!found) process.exitCode = 1;
}
