import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Song } from "../lib/music";

export default function Music() {
  const [track, setTrack] = useState<Song | null>(null);
  const record = useRef<HTMLDivElement>(null);
  const artist = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let timer: number;
    let controller: AbortController | undefined;
    async function refresh() {
      window.clearTimeout(timer);
      controller?.abort();
      if (document.hidden) return;
      controller = new AbortController();
      const { signal } = controller;
      const next = await fetch("/api/music", { signal })
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null);
      if (signal.aborted) return;
      setTrack(next);
      timer = window.setTimeout(refresh, 30_000);
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      controller?.abort();
      window.clearTimeout(timer);
    };
  }, []);

  useLayoutEffect(() => {
    const line = record.current;
    const suffix = artist.current;
    const music = line?.parentElement;
    const row = music?.parentElement;
    if (!line || !suffix || !music || !row) return;
    const measure = () => {
      suffix.hidden = false;
      suffix.hidden = suffix.getBoundingClientRect().right > line.getBoundingClientRect().right;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    for (const el of [...row.children, ...music.children]) observer.observe(el);
    document.fonts.addEventListener("loadingdone", measure);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", measure);
      window.removeEventListener("resize", measure);
    };
  }, [track]);

  if (!track) return null;
  const shortTitle = track.title.length > 28 ? track.title.replace(/\s+\([^()]+\)$/, "") : track.title;
  const full = `${track.title} by ${track.artist}`;
  return (
    <div className="music" title={full}>
      <span className="music-label">{track.playing ? "listening to" : "last played"}</span>
      {track.cover && (
        <img
          key={track.cover}
          alt=""
          src={track.cover}
          referrerPolicy="no-referrer"
          onError={(event) => {
            event.currentTarget.style.display = "none";
          }}
        />
      )}
      <div className="record" ref={record}>
        <a href={track.url} aria-label={full} target="_blank" rel="noreferrer">
          {shortTitle}
        </a>
        <span className="artist" ref={artist} aria-hidden="true">
          {" "}
          by {track.artist}
        </span>
      </div>
    </div>
  );
}
