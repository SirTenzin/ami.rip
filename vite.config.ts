import mdx from "@mdx-js/rollup";
import react from "@vitejs/plugin-react";
import remarkBreaks from "remark-breaks";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMdxFrontmatter from "remark-mdx-frontmatter";
import type { PluggableList } from "unified";
import { defineConfig, loadEnv, type Plugin } from "vite";

import { localGitHubToken } from "./scripts/local-github";
import { fetchContributions } from "./src/lib/github/contributions";
import { musicResponse } from "./src/lib/music";
import mdxShortcodes from "./src/lib/build/mdxShortcodes";
import { remarkLeadingImageBreak, remarkSourceSpacing } from "./src/lib/markdown/plugins";

// Dev-only mirror of the production Worker route, with a small per-day cache.
// The PAT stays server-side (never bundled into the client).
function githubHeatmapDev(token: string, login: string): Plugin {
  let cache: { date: string; body: string } | null = null;

  return {
    name: "github-heatmap-dev",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.startsWith("/api/github-heatmap")) return next();
        try {
          const today = new Date().toISOString().slice(0, 10);
          if (!cache || cache.date !== today) {
            const auth = localGitHubToken(token);
            if (!auth) {
              res.statusCode = 503;
              res.setHeader("content-type", "application/json");
              res.end(JSON.stringify({ error: "Sign in with gh auth login or set PAT" }));
              return;
            }
            const data = await fetchContributions(login, auth);
            cache = { date: today, body: JSON.stringify(data) };
          }
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(cache.body);
        } catch {
          res.statusCode = 502;
          res.end(JSON.stringify({ error: "GitHub calendar unavailable" }));
        }
      });
    },
  };
}

const remarkPlugins = [
  remarkFrontmatter,
  remarkMdxFrontmatter,
  remarkGfm,
  remarkBreaks,
  remarkLeadingImageBreak,
  remarkSourceSpacing,
] as unknown as PluggableList;

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");

  return {
    build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) {
            return;
          }

          if (
            id.includes("@mdx-js") ||
            id.includes("remark") ||
            id.includes("micromark") ||
            id.includes("unified")
          ) {
            return "markdown";
          }

          if (id.includes("react-router")) {
            return "router";
          }

          if (id.includes("react")) {
            return "react";
          }
        },
      },
    },
  },
  plugins: [
    {
      name: "music-dev",
      configureServer(server) {
        server.middlewares.use("/api/music", async (_req, res) => {
          const response = await musicResponse(env.STATSFM_USER_ID);
          res.setHeader("content-type", "application/json");
          res.setHeader("cache-control", "no-store");
          res.end(await response.text());
        });
      },
    },
    githubHeatmapDev(env.PAT, env.GITHUB_LOGIN || "SirTenzin"),
    mdxShortcodes(),
    {
      enforce: "pre",
      ...mdx({
        providerImportSource: "@mdx-js/react",
        remarkPlugins,
      }),
    },
    react({ include: /\.(mdx|js|jsx|ts|tsx)$/ }),
  ],
  };
});
