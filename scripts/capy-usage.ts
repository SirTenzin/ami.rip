import { USAGE, type UsageData, type UsageDay, type UsageModel } from "../src/data/usage";
import { localDays, scanFailure } from "./slopmeter";

const firstDay = "2026-10-01";
const midnight = (day: string) => `${day}T00:00:00.000Z`;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayMs = 86_400_000;
const modelName = (name: string) => name.replace(/^(anthropic|openai)\//, "").replace(/-\d{8}$/, "");

export async function capyDays(key: string, user: string, to: Date, request = fetch) {
  if (!key.trim() || !/^user_[a-zA-Z0-9]+$/.test(user)) throw new Error("Set CAPY_API_KEY and one CAPY_USER_ID");
  const url = new URL("https://api.capy.ai/api/v1/usage/series");
  url.search = new URLSearchParams({
    from: midnight(firstDay), to: to.toISOString(), userIds: user, granularity: "day", limit: "1000",
  }).toString();
  url.searchParams.append("groupBy", "user");
  url.searchParams.append("groupBy", "item");
  const days = new Map<string, UsageDay>();
  const cursors = new Set<string>();
  const seen = new Set<string>();
  for (;;) {
    const response = await request(url.toString(), {
      headers: { Authorization: `Bearer ${key}` }, redirect: "error", credentials: "omit",
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`Capy usage ${response.status}`);
    const page = await response.json();
    if (page.granularity !== "day" || !Array.isArray(page.items)) throw new Error("Unexpected Capy page");
    for (const { start, dimensions, tokens } of page.items) {
      if (dimensions.userId !== user) throw new Error("Unexpected Capy user");
      if (dimensions.itemType !== "llm") continue;
      const date = start.slice(0, 10);
      const id = `${date}:${dimensions.itemId}`;
      if (Date.parse(start) !== Date.parse(midnight(date)) || date < firstDay || Date.parse(start) >= +to ||
          !dimensions.itemId || seen.has(id)) throw new Error("Unexpected Capy bucket");
      seen.add(id);
      const { inputTokens, outputTokens } = tokens;
      if (![inputTokens, outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)) {
        throw new Error("Invalid token count");
      }
      const total = inputTokens + outputTokens;
      if (!total) continue;
      const day = days.get(date) ?? { date, total: 0, models: [] as UsageModel[] };
      day.total += total;
      day.models.push({ name: dimensions.itemId.split("/").pop(), total });
      days.set(date, day);
    }
    if (page.cursor === null) break;
    if (typeof page.cursor !== "string" || !page.cursor || cursors.has(page.cursor)) throw new Error("Invalid Capy cursor");
    cursors.add(page.cursor);
    url.searchParams.set("cursor", page.cursor);
  }
  if (!days.size) throw new Error("No personal Capy tokens found");
  return [...days.values()];
}

export async function refresh(scan: () => Promise<UsageDay[]>, personal: () => Promise<UsageDay[]>) {
  const [local, capy] = await Promise.allSettled([scan(), personal()]);
  if (local.status === "rejected" || !local.value.some(d => d.total > 0)) {
    const reason = local.status === "rejected" ? scanFailure(local.reason) : "No token totals.";
    throw new Error(`Local scan failed: ${reason} Check providers with bun scripts/slopmeter.ts --check`);
  }
  if (capy.status === "rejected") {
    const message = capy.reason instanceof Error ? capy.reason.message : "";
    throw new Error(/^(Capy usage \d{3}|Unexpected Capy user|No personal Capy tokens found)$/.test(message)
      ? message : "Could not load personal Capy usage. Check your connection, key and user ID.");
  }
  return { local: local.value, capy: capy.value };
}

export function combine(base: UsageData, fresh: UsageDay[], end: string): UsageData {
  const merged = new Map(base.daily.map(day => [day.date, day]));
  const scanned = new Map<string, { total: number; models: Map<string, number> }>();
  for (const day of fresh) {
    if (!day.total || day.date < firstDay) continue;
    const entry = scanned.get(day.date) ?? { total: 0, models: new Map<string, number>() };
    entry.total += day.total;
    for (const model of day.models) {
      const name = modelName(model.name);
      entry.models.set(name, (entry.models.get(name) ?? 0) + model.total);
    }
    scanned.set(day.date, entry);
  }
  for (const [date, entry] of scanned) {
    if ((merged.get(date)?.total ?? 0) > entry.total) continue;
    const models = [...entry.models].map(([name, total]) => ({ name, total }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    merged.set(date, { date, total: entry.total, models });
  }
  const daily = [...merged.values()].sort((a, b) => a.date.localeCompare(b.date));
  const totals = new Map<string, number>();
  const recent = new Map<string, number>();
  let activeDays = 0, longestStreak = 0, streak = 0, prev = 0, totalTokens = 0;
  let peak = daily[0];
  for (const day of daily) {
    if (!day.total) continue;
    const time = Date.parse(day.date);
    streak = time - prev === dayMs ? streak + 1 : 1;
    prev = time;
    longestStreak = Math.max(longestStreak, streak);
    activeDays++;
    totalTokens += day.total;
    if (day.total > peak.total) peak = day;
    for (const model of day.models) {
      const name = modelName(model.name);
      const { total } = model;
      totals.set(name, (totals.get(name) ?? 0) + total);
      if (Date.parse(end) - time < 30 * dayMs) recent.set(name, (recent.get(name) ?? 0) + total);
    }
  }
  const top = (values: Map<string, number>) => {
    const [name, total] = [...values].sort((a, b) => b[1] - a[1])[0] ?? ["—", 0];
    return { name, total };
  };
  return {
    start: base.start, end, totalTokens, activeDays, longestStreak,
    currentStreak: iso(prev) === end ? streak : 0,
    mostUsedModel: top(totals), recentModel: top(recent),
    maxDay: { date: peak.date, total: peak.total }, daily,
  };
}

if (import.meta.main) {
  const path = "src/data/usage.ts";
  const source = await Bun.file(path).text();
  const marker = "export const USAGE: UsageData = ";
  const stamp = "// Generated by bun sm from local and personal usage.";
  if (!source.includes(marker)) throw new Error("Unrecognized usage snapshot");
  const now = new Date();
  const preview = process.argv.includes("--preview");
  const key = process.env.CAPY_API_KEY ?? "";
  const user = process.env.CAPY_USER_ID ?? "";
  const localOnly = preview && !key && !user;
  if (!localOnly && (!key.trim() || !/^user_[a-zA-Z0-9]+$/.test(user))) {
    console.error("Set CAPY_API_KEY and your single CAPY_USER_ID in .env.local. Nothing published.");
    process.exit(1);
  }
  if (localOnly) console.warn("No Capy credentials: previewing local usage with saved history only.");
  const { local, capy } = await refresh(() => localDays(preview), () => localOnly ? Promise.resolve([]) : capyDays(key, user, now))
    .catch(error => { console.error(error.message); process.exit(1); });
  const data = combine(USAGE, [...local, ...capy], iso(+now));
  if (preview) {
    const { createServer } = await import("vite");
    const usagePath = Bun.resolveSync("../src/data/usage.ts", import.meta.dir);
    const server = await createServer({
      server: { host: "127.0.0.1" },
      plugins: [{
        name: "combined-usage-preview",
        enforce: "pre",
        load(id) {
          if (id === usagePath) {
            return `export const USAGE = ${JSON.stringify(data)};`;
          }
        },
      }],
    });
    await server.listen();
    const localCount = local.filter(d => d.total && d.date >= firstDay).length;
    console.log(`Preview: ${localCount} local days, ${capy.length} Capy days, ${data.totalTokens.toLocaleString("en-US")} combined tokens. Ctrl+C to stop.`);
    server.printUrls();
  } else {
    const types = source.slice(source.indexOf("\n"), source.indexOf(marker));
    await Bun.write(path, `${stamp}${types}${marker}${JSON.stringify(data)};\n`);
  }
}
