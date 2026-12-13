import { execFileSync } from "node:child_process";

export function localGitHubToken(explicit = process.env.PAT) {
  if (explicit?.trim()) return explicit.trim();
  if (process.env.CI || process.env.VERCEL || process.env.NODE_ENV === "production") return "";
  try {
    return execFileSync("gh", ["auth", "token", "--hostname", "github.com"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    }).trim();
  } catch {
    return "";
  }
}
