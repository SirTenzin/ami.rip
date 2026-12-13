export type Song = {
  playing: boolean;
  title: string;
  artist: string;
  cover: string | null;
  url: string;
};

type Track = {
  id: number;
  name: string;
  artists?: { name: string }[];
  albums?: { image?: string }[];
  externalIds?: { spotify?: string[] };
};

function artwork(image?: string) {
  if (!image || !URL.canParse(image)) return null;
  const url = new URL(image);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (!/^(i\.scdn\.co|is\d+-ssl\.mzstatic\.com)$/.test(url.hostname)) return null;
  return url.origin + url.pathname;
}

function song(track: Track | undefined, playing: boolean): Song | null {
  if (!track || !Number.isSafeInteger(track.id) || track.id < 1 || !track.name?.trim()) return null;
  const artist = track.artists
    ?.map((a) => a.name?.trim())
    .filter(Boolean)
    .join(", ");
  if (!artist) return null;
  const spotify = track.externalIds?.spotify?.[0];
  return {
    playing,
    title: track.name,
    artist,
    cover: artwork(track.albums?.[0]?.image),
    url:
      spotify && /^[a-zA-Z0-9]{22}$/.test(spotify)
        ? `https://open.spotify.com/track/${spotify}`
        : `https://stats.fm/track/${track.id}`,
  };
}

async function getSong(user: string): Promise<Song | null> {
  if (!/^[\w-][\w.-]{0,99}$/.test(user)) return null;
  const base = `https://api.stats.fm/api/v1/users/${user}/streams`;
  const options = { credentials: "omit", redirect: "manual", signal: AbortSignal.timeout(5000) } as const;
  const current = await fetch(`${base}/current`, options);
  if (!current.ok) return null;
  if (current.status !== 204) {
    const { item } = (await current.json()) as { item?: { isPlaying: boolean; track: Track } | null };
    if (item?.isPlaying === true) return song(item.track, true);
  }
  const recent = await fetch(`${base}/recent?limit=1`, options);
  if (!recent.ok || recent.status === 204) return null;
  const { items } = (await recent.json()) as { items?: { track: Track }[] };
  return song(items?.[0]?.track, false);
}

export async function musicResponse(user = "amianthus") {
  const track = await getSong(user.trim()).catch(() => null);
  return Response.json(track, {
    headers: { "cache-control": track ? "public, max-age=0, s-maxage=15" : "no-store" },
  });
}
