import { type PointerEvent, useEffect, useMemo, useState } from "react";

import type { Contributions } from "../lib/github/contributions";
import { USAGE, type UsageDay, type UsageModel } from "../data/usage";
import "./calendar.css";

const SIZE = 11;
const GAP = 3;
const STEP = SIZE + GAP;
const TOKEN_LEVELS = ["#242422", "#3a2f6b", "#5544a8", "#7a68df", "#a594ff"];
const GH_LEVELS = ["#242422", "#0e4429", "#006d32", "#26a641", "#39d353"];

function formatTokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${Math.round(n / 1e6)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return `${n}`;
}

function prettyModel(name: string): string {
  return (name.split("/").pop() ?? name)
    .replace(/^anthropic\./, "")
    .replace(/^claude-/, "")
    .replace(/^gpt-/, "gpt ")
    .replace(/(\d)-(\d)/g, "$1.$2")
    .replace(/-/g, " ");
}

function formatDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`)
    .toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    .toLowerCase();
}

function mergedModels(day: UsageDay): UsageModel[] {
  const totals = new Map<string, number>();
  for (const model of day.models) {
    const key = prettyModel(model.name);
    totals.set(key, (totals.get(key) ?? 0) + model.total);
  }
  return [...totals.entries()]
    .map(([name, total]) => ({ name, total }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 5);
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="accolade-stat">
      <span className="accolade-stat__value">{value}</span>
      <span className="accolade-stat__label">{label}</span>
    </div>
  );
}

const dayMs = 86_400_000;
const utcDay = () => Math.floor(Date.now() / dayMs) * dayMs;
const tokens = new Map(USAGE.daily.map((d) => [d.date, d]));
const sorted = USAGE.daily
  .map((d) => d.total)
  .filter(Boolean)
  .sort((a, b) => a - b);
const thresholds = [0.25, 0.5, 0.75].map((q) => sorted[Math.floor(q * (sorted.length - 1))]);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
function calendar(end: number, gh?: Contributions | null) {
  const weeks = 52;
  const start = end - (weeks * 7 - 1) * dayMs;
  const daily = new Map(gh?.days.map((d) => [d.date, d]));
  const cells = [];
  for (let ms = start, index = 0; ms <= end; ms += dayMs, index++) {
    const date = iso(ms);
    const token = tokens.get(date);
    const contribution = daily.get(date);
    const level = token?.total ? 1 + thresholds.filter((n) => token.total > n).length : 0;
    cells.push({ date, col: Math.floor(index / 7), row: index % 7, token, contribution, level });
  }
  return { cells, width: weeks * STEP - GAP, height: 7 * STEP - GAP };
}
type Field = "tokens" | "github";
type Chart = ReturnType<typeof calendar>;

function Calendar({ field, grid, loading = false }: { field: Field; grid: Chart; loading?: boolean }) {
  const [index, setIndex] = useState<number | null>(null);
  const cell = index === null ? null : grid.cells[index];
  const height = grid.height;
  const label = field === "tokens" ? "AI token usage" : "GitHub contributions";
  const active = cell && !loading;
  const px = cell ? ((cell.col * STEP + SIZE / 2) / grid.width) * 100 : 0;
  const py = cell ? ((cell.row * STEP) / height) * 100 : 0;
  function point(event: PointerEvent<SVGSVGElement>) {
    const b = event.currentTarget.getBoundingClientRect();
    const col = Math.floor(((event.clientX - b.left) * grid.width) / b.width / STEP);
    const row = Math.floor(((event.clientY - b.top) * height) / b.height / STEP);
    const idx = col * 7 + row;
    return !loading && idx >= 0 && idx < grid.cells.length ? idx : null;
  }
  return (
    <div className={`cal-panel cal-${field}`}>
      <div className="cal-plot" onBlur={() => setIndex(null)}>
        <svg
          preserveAspectRatio="xMidYMid meet"
          className="heatmap__grid"
          role="img"
          aria-label={
            loading
              ? "Loading GitHub contributions"
              : `${label}: ${formatDate(grid.cells[0].date)} to ${formatDate(grid.cells.at(-1)!.date)}`
          }
          aria-busy={loading}
          tabIndex={loading ? -1 : 0}
          viewBox={`0 0 ${grid.width} ${height}`}
          onDragStart={(event) => event.preventDefault()}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") setIndex(null);
          }}
          onPointerMove={(e) => {
            if (e.pointerType !== "mouse") return;
            setIndex(point(e));
          }}
          onPointerDown={(e) => {
            const idx = point(e);
            e.currentTarget.focus({ preventScroll: true });
            setIndex(idx === index && e.pointerType !== "mouse" ? null : idx);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setIndex(null);
              return;
            }
            const delta: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
            if (!(e.key in delta) && e.key !== "Home" && e.key !== "End") return;
            e.preventDefault();
            setIndex(
              e.key === "Home"
                ? 0
                : e.key === "End" || index === null
                  ? grid.cells.length - 1
                  : Math.max(0, Math.min(grid.cells.length - 1, index + delta[e.key])),
            );
          }}
        >
          {grid.cells.map((c, i) => {
            const x = c.col * STEP,
              y = c.row * STEP;
            return (
              <g key={c.date} data-date={c.date}>
                <rect
                  x={x}
                  y={y}
                  width={SIZE}
                  height={SIZE}
                  rx={2}
                  className={loading ? "cal-loading" : undefined}
                  style={loading ? { animationDelay: `${c.col * 18 - 1000}ms` } : undefined}
                  fill={field === "tokens" ? TOKEN_LEVELS[c.level] : GH_LEVELS[c.contribution?.level ?? 0]}
                />
                {active && i === index && (
                  <rect
                    className="current"
                    x={x - 1}
                    y={y - 1}
                    width={SIZE + 2}
                    height={SIZE + 2}
                    rx="2"
                    fill="none"
                    stroke="#eee"
                    strokeWidth="1.45"
                  />
                )}
              </g>
            );
          })}
        </svg>
        {active && (
          <div
            role="status"
            className="cal-tip"
            style={{ left: `clamp(110px, ${px}%, 100% - 110px)`, top: `${py}%` }}
          >
            <div className="cal-date">{formatDate(cell.date)}</div>
            {field !== "github" && (
              <div className="cal-value key-token">
                tokens <b>{cell.token?.total.toLocaleString("en-US") ?? "not recorded"}</b>
              </div>
            )}
            {field !== "tokens" && (
              <div className="cal-value key-github">
                contributions{" "}
                <b>
                  {cell.contribution?.count.toLocaleString("en-US") ?? (loading ? "loading" : "unavailable")}
                </b>
              </div>
            )}
            {field !== "github" &&
              cell.token &&
              mergedModels(cell.token).map((model) => (
                <div className="cal-model" key={model.name}>
                  <span
                    style={{
                      background: `linear-gradient(to right,#413769 ${(100 * model.total) / cell.token!.total}%, transparent 0)`,
                    }}
                  >
                    {model.name}
                  </span>
                  <span>{formatTokens(model.total)}</span>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function Accolades() {
  const [gh, setGh] = useState<Contributions | null>();
  const [attempt, setAttempt] = useState(0);
  const [end, setEnd] = useState(utcDay);

  useEffect(() => {
    const timer = window.setTimeout(() => setEnd(utcDay()), Math.max(1, end + dayMs - Date.now() + 100));
    return () => window.clearTimeout(timer);
  }, [end]);

  useEffect(() => {
    const controller = new AbortController();
    let mounted = true;
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    fetch("/api/github-heatmap", { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((json: Contributions | null) => {
        if (!mounted) return;
        setGh(
          json &&
            Number.isSafeInteger(json.total) &&
            Array.isArray(json.days) &&
            json.days.length &&
            json.days.every(
              (d) =>
                d &&
                /^\d{4}-\d\d-\d\d$/.test(d.date) &&
                Number.isSafeInteger(d.count) &&
                Number.isInteger(d.level) &&
                d.level >= 0 &&
                d.level <= 4,
            )
            ? json
            : null,
        );
      })
      .catch(() => {
        if (mounted) setGh(null);
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      mounted = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [attempt, end]);

  const grid = useMemo(() => calendar(end, gh), [end, gh]);
  const retry = () => {
    setGh(undefined);
    setAttempt((value) => value + 1);
  };
  return (
    <section className="accolades" id="accolades">
      <h4>accolades</h4>
      <div className="accolade-stats">
        <Stat label="contributions" value={gh ? gh.total.toLocaleString("en-US") : "—"} />
        <Stat label="tokens" value={formatTokens(USAGE.totalTokens)} />
        <Stat label="active days" value={`${USAGE.activeDays}`} />
        <Stat label="longest streak" value={`${USAGE.longestStreak}d`} />
        <Stat label="top model" value={prettyModel(USAGE.mostUsedModel.name)} />
      </div>
      <div className="cal-layout">
        <Calendar grid={grid} field="tokens" />
        {gh === null ? (
          <div className="cal-failure" role="status">
            github unavailable <button onClick={retry}>retry</button>
          </div>
        ) : (
          <Calendar grid={grid} field="github" loading={gh === undefined} />
        )}
      </div>
    </section>
  );
}
