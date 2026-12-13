import { expect, spyOn, test } from "bun:test";
import { diagnoseContributions, fetchContributions } from "../src/lib/github/contributions";
import { USAGE } from "../src/data/usage";
import { capyDays, combine, refresh } from "./capy-usage";
import { parseLocal } from "./slopmeter";

test("GitHub restricted counts stay diagnostic and partial responses fail closed", async () => {
  const day = { date: "2026-01-01", contributionCount: 8, contributionLevel: "THIRD_QUARTILE" };
  const contributionCalendar = { totalContributions: 11, weeks: [{ contributionDays: [day] }] };
  const data = {
    viewer: { login: "TEST" },
    user: { contributionsCollection: { contributionCalendar, restrictedContributionsCount: 6 } },
  };
  const mock = spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ data }, { headers: { "x-oauth-scopes": "read:user" } }));
  try {
    expect(await fetchContributions("test", "fixture")).toEqual({
      login: "test", total: 11, days: [{ date: day.date, count: 8, level: 3 }],
    });
    expect(JSON.parse(String(mock.mock.calls[0][1]?.body)).variables.diagnose).toBe(false);
    expect(await diagnoseContributions("test", "fixture")).toMatchObject({
      calendarTotal: 11, dailySum: 8, restrictedCount: 6, viewerMatchesLogin: true, profileScopeReported: true,
    });
    mock.mockResolvedValueOnce(Response.json({ data, errors: [{ message: "sensitive" }] }));
    await expect(fetchContributions("test", "fixture")).rejects.toThrow("Incomplete GitHub calendar");
  } finally {
    mock.mockRestore();
  }
});

const user = "user_test";
const to = new Date("2026-10-03T00:00:00Z");
const row = {
  start: "2026-10-01T00:00:00.000Z",
  dimensions: { userId: user, itemType: "llm", itemId: "vendor/model" },
  tokens: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 8, cacheWriteTokens: 1 },
};
const page = (items: unknown[], cursor: string | null = null) => Response.json({ items, cursor, granularity: "day" });

test("every page stays scoped; only model input + output counts and reruns replace", async () => {
  let calls = 0;
  const days = await capyDays("fixture", user, to, async (url, init) => {
    const params = new URL(String(url)).searchParams;
    expect(params.getAll("userIds")).toEqual([user]);
    expect(params.getAll("groupBy")).toEqual(["user", "item"]);
    expect(init?.credentials).toBe("omit");
    if (++calls === 1) return page([row], "next");
    expect(params.get("cursor")).toBe("next");
    return page([{ ...row, start: "2026-10-02T00:00:00Z" }, { dimensions: { userId: user, itemType: "machine" } }]);
  });
  expect(calls).toBe(2);
  const base = { ...USAGE, daily: USAGE.daily.filter(d => d.date < "2026-10-01") };
  const result = combine(base, days, "2026-10-02");
  expect(result.totalTokens).toBe(USAGE.daily.filter(d => d.date < "2026-10-01").reduce((s, d) => s + d.total, 0) + 24);
  expect(combine(result, days, result.end)).toEqual(result);
});

test("fresh local + Capy use a single daily floor, including prior post-cutover snapshots", () => {
  const date = "2026-10-02";
  const local = parseLocal({ version: "2026-03-03", providers: [{ provider: "all", daily: [
    { date, total: 11, breakdown: [{ name: "model", tokens: { total: 11 } }] },
  ] }] });
  const personal = { date, total: 13, models: [{ name: "openai/model", total: 13 }] };
  const historical = { ...personal, date: "2026-10-01" };
  const base = { ...USAGE, daily: [historical, personal] };
  const merged = combine(base, [...local, personal], date);
  expect(merged.daily.map(d => d.total)).toEqual([13, 24]);
  expect(merged.totalTokens).toBe(37);
  expect(merged.mostUsedModel).toEqual({ name: "model", total: 37 });
  expect(merged.daily[1].models).toEqual([{ name: "model", total: 24 }]);
  expect(merged.currentStreak).toBe(2);
  expect(merged.maxDay).toEqual({ date, total: 24 });
  expect(combine(merged, [...local, personal], date)).toEqual(merged);
  expect(combine(merged, local, date)).toEqual(merged);
  expect(combine(merged, [{ ...personal, date: "2026-09-30" }], date)).toEqual(merged);
  expect(() => parseLocal({ version: "2026-03-03", providers: [{ provider: "capy", daily: [] }] })).toThrow();
});

test("both scans start before either finishes; a failed scan blocks publication", async () => {
  const started: string[] = [];
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const scan = async (name: string) => {
    started.push(name);
    await gate;
    return [{ date: "2026-10-02", total: 1, models: [] }];
  };
  const result = refresh(() => scan("local"), () => scan("capy"));
  expect(started).toEqual(["local", "capy"]);
  finish();
  expect((await result).capy).toHaveLength(1);
  const fail = async () => { throw new Error("private"); };
  await expect(refresh(fail, () => scan("capy"))).rejects.toThrow("Local scan failed");
  await expect(refresh(() => scan("local"), fail)).rejects.toThrow("Could not load personal Capy usage");
});

test("rejects missing or multiple users before fetch and mismatches even on later pages", async () => {
  let calls = 0;
  const request = async () => ++calls === 1 ? page([row], "next") : page([{ dimensions: { userId: "other" } }]);
  for (const id of ["", "user_a,user_b"]) await expect(capyDays("fixture", id, to, request)).rejects.toThrow();
  expect(calls).toBe(0);
  await expect(capyDays("fixture", user, to, request)).rejects.toThrow("Unexpected Capy user");
  await expect(capyDays("fixture", user, to, async () => page([row, row]))).rejects.toThrow();
});
