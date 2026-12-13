import { diagnoseContributions } from "../src/lib/github/contributions";
import { localGitHubToken } from "./local-github";

const token = localGitHubToken();
if (!token) {
  console.error("Sign in with gh auth login or set PAT in your local environment.");
  process.exit(1);
}

try {
  console.log(await diagnoseContributions(process.env.GITHUB_LOGIN || "SirTenzin", token));
} catch (error) {
  const status = error instanceof Error && /^github graphql \d{3}$/.test(error.message) ? error.message : "";
  console.error("GitHub check failed. Check authentication, permissions and organization policy.", status);
  process.exitCode = 1;
}
