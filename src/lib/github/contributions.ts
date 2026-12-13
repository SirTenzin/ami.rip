// GitHub contributions via the authenticated GraphQL API. Runs in the
// Vercel Edge Function (prod, token from the PAT env var) and the Vite dev
// middleware (token from .env). Contract-stable — no HTML scraping.

export type ContribDay = { date: string; level: number; count: number };
export type Contributions = { login: string; total: number; days: ContribDay[] };

const LEVEL: Record<string, number> = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};

const QUERY = `query($login: String!, $diagnose: Boolean!) {
  viewer @include(if: $diagnose) { login }
  user(login: $login) {
    contributionsCollection {
      restrictedContributionsCount @include(if: $diagnose)
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount contributionLevel } }
      }
    }
  }
}`;

type GraphQLResponse = {
  data?: {
    viewer?: { login: string };
    user?: {
      contributionsCollection: {
        restrictedContributionsCount?: number;
        contributionCalendar: {
          totalContributions: number;
          weeks: Array<{
            contributionDays: Array<{
              date: string;
              contributionCount: number;
              contributionLevel: string;
            }>;
          }>;
        };
      };
    };
  };
  errors?: unknown[];
};

async function queryCalendar(login: string, token: string, diagnose: boolean) {
  if (!token) throw new Error("Set PAT in the local environment");
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    headers: {
      authorization: `bearer ${token}`,
      "content-type": "application/json",
      "user-agent": "nomo-portfolio-heatmap",
    },
    body: JSON.stringify({ query: QUERY, variables: { login, diagnose } }),
  });

  if (!response.ok) {
    throw new Error(`github graphql ${response.status}`);
  }

  const json = (await response.json()) as GraphQLResponse;
  const collection = json.data?.user?.contributionsCollection;
  if (json.errors?.length || !collection?.contributionCalendar) throw new Error("Incomplete GitHub calendar");
  return { collection, viewer: json.data?.viewer, headers: response.headers };
}

export async function diagnoseContributions(login: string, token: string) {
  const { collection, viewer, headers } = await queryCalendar(login, token, true);
  const scopes = headers.get("x-oauth-scopes");
  const days = collection.contributionCalendar.weeks.flatMap(w => w.contributionDays);
  return {
    viewerMatchesLogin: viewer?.login.toLowerCase() === login.toLowerCase(),
    profileScopeReported: scopes === null ? null : scopes.split(",").some(s => ["user", "read:user"].includes(s.trim())),
    ssoHeaderPresent: headers.has("x-github-sso"),
    firstDay: days[0]?.date,
    lastDay: days.at(-1)?.date,
    calendarTotal: collection.contributionCalendar.totalContributions,
    dailySum: days.reduce((n, day) => n + day.contributionCount, 0),
    restrictedCount: collection.restrictedContributionsCount,
  };
}

export async function fetchContributions(login: string, token: string): Promise<Contributions> {
  const { collection } = await queryCalendar(login, token, false);
  const calendar = collection.contributionCalendar;
  const days = calendar.weeks
    .flatMap((week) => week.contributionDays)
    .map((day) => ({
      date: day.date,
      level: LEVEL[day.contributionLevel] ?? 0,
      count: day.contributionCount,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return { login, total: calendar.totalContributions, days };
}
