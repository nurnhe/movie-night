import { formatRuntime } from "./filters";
import { KIND_LABELS, kindOf, statusOf } from "./media";
import { isStars } from "./ratings";
import type { Movie } from "./types";

// A plain-markdown picture of one person's taste, for pasting into (or linking from) an AI chat.
// Only titles shared with everyone and the person's own private ones go in: group titles belong to
// other people too, and the summary may be read by anyone holding the link. No names or emails go in.

export const SUMMARY_TTL_HOURS = 24;
export const MAX_SUMMARY_CHARS = 200_000; // well under Firestore's 1 MiB document limit; matches firestore.rules

export function summaryMovies(movies: Movie[], me: string): Movie[] {
  return movies.filter((m) => m.shared_with === "all" || (m.shared_with === "me" && m.owner === me));
}

const clean = (text: string) => text.replace(/\s+/g, " ").trim();

function describe(m: Movie): string {
  const bits: string[] = [];
  if (m.year) bits.push(String(m.year));
  bits.push(KIND_LABELS[kindOf(m)]);
  const runtime = formatRuntime(m.runtime);
  if (runtime) bits.push(m.media_type === "tv" ? `${runtime} per episode` : runtime);
  const extra: string[] = [];
  if (m.genres.length) extra.push(m.genres.join(", "));
  if (m.tags.length) extra.push(`tags: ${m.tags.join(", ")}`);
  return `${clean(m.title)} (${bits.join(", ")})${extra.length ? ` · ${extra.join(" · ")}` : ""}`;
}

const stars = (n: number) => `${n}/5`;

interface GenreStat { genre: string; count: number; mean: number }

// Genres among the titles I rated, best-liked first. A genre needs two ratings to count.
export function genreStats(rated: { genres: string[]; stars: number }[]): GenreStat[] {
  const by = new Map<string, number[]>();
  for (const r of rated) for (const g of r.genres) by.set(g, [...(by.get(g) ?? []), r.stars]);
  return [...by.entries()]
    .filter(([, list]) => list.length >= 2)
    .map(([genre, list]) => ({ genre, count: list.length, mean: list.reduce((a, b) => a + b, 0) / list.length }))
    .sort((a, b) => b.mean - a.mean || b.count - a.count || a.genre.localeCompare(b.genre));
}

const round1 = (n: number) => String(Math.round(n * 10) / 10);

export function buildSummary(all: Movie[], me: string, now: Date): string {
  const movies = summaryMovies(all, me);
  const mine = (m: Movie) => (isStars(m.ratings[me]) ? m.ratings[me] : null);
  const watched = movies.filter((m) => statusOf(m) === "done");
  const rated = watched.filter((m) => mine(m) != null)
    .sort((a, b) => (mine(b) ?? 0) - (mine(a) ?? 0) || (b.watched_at ?? "").localeCompare(a.watched_at ?? ""));
  const unrated = watched.filter((m) => mine(m) == null);
  const watching = movies.filter((m) => statusOf(m) === "watching");
  const todo = movies.filter((m) => statusOf(m) === "todo");

  const lines: string[] = [
    "# My movie and TV taste",
    "",
    `Exported from a shared watchlist app on ${now.toISOString().slice(0, 10)}. Ratings are mine, out of 5 stars (half stars allowed).`,
    "Please use this to recommend movies, TV shows or anime I'm likely to enjoy, and say briefly why each one fits.",
    "Everything listed below is already watched or already on my list, so don't recommend those.",
    "",
    "## At a glance",
    "",
  ];

  if (rated.length) {
    const values = rated.map((m) => mine(m) as number);
    lines.push(`- Rated ${rated.length} title${rated.length === 1 ? "" : "s"}, average ${round1(values.reduce((a, b) => a + b, 0) / values.length)}/5.`);
    const genres = genreStats(rated.map((m) => ({ genres: m.genres, stars: mine(m) as number })));
    if (genres.length) {
      const top = genres.slice(0, 5).map((g) => `${g.genre} (${round1(g.mean)}/5 over ${g.count})`);
      lines.push(`- Best-liked genres: ${top.join(", ")}.`);
      const low = genres.filter((g) => g.mean < 3).slice(-3).reverse();
      if (low.length) lines.push(`- Least-liked genres: ${low.map((g) => `${g.genre} (${round1(g.mean)}/5 over ${g.count})`).join(", ")}.`);
    }
  } else {
    lines.push("- No ratings yet.");
  }
  const kinds = new Map<string, number>();
  for (const m of watched) kinds.set(KIND_LABELS[kindOf(m)], (kinds.get(KIND_LABELS[kindOf(m)]) ?? 0) + 1);
  if (kinds.size) lines.push(`- Watched: ${[...kinds.entries()].map(([k, n]) => `${n} ${k.toLowerCase()}${n === 1 ? "" : "s"}`).join(", ")}.`);
  const tagCounts = new Map<string, number>();
  for (const m of movies) for (const t of m.tags) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
  const tags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([t]) => t);
  if (tags.length) lines.push(`- Our own tags, most used first: ${tags.join(", ")}.`);

  const section = (title: string, items: string[]) => {
    if (!items.length) return;
    lines.push("", `## ${title}`, "", ...items.map((i) => `- ${i}`));
  };
  section("Watched and rated (highest first)", rated.map((m) => `${stars(mine(m) as number)} · ${describe(m)}`));
  section("Watched, not rated", unrated.map(describe));
  section("Watching now", watching.map(describe));
  section("Want to watch", todo.map(describe));

  let text = lines.join("\n") + "\n";
  if (text.length > MAX_SUMMARY_CHARS) text = text.slice(0, MAX_SUMMARY_CHARS - 40).replace(/\n[^\n]*$/, "") + "\n\n(List cut short.)\n";
  return text;
}

// What to paste into a chat along with the link.
export const promptForLink = (url: string) =>
  `Read my movie list at ${url} and recommend 10 movies or shows I'd like that aren't on it, with a line on why each fits.`;

// The public address of a summary. With a summary Worker set up (VITE_SUMMARY_URL, see README) it's a clean
// <worker>/summary/<id>.md that returns plain markdown. Otherwise it's Firestore's REST address, which serves the
// document to anyone the rules allow with no sign-in; the mask keeps the answer to just the markdown.
export function summaryUrl(projectId: string, id: string, workerUrl = ""): string {
  const base = workerUrl.trim().replace(/\/+$/, "");
  if (base) return `${base}/summary/${encodeURIComponent(id)}.md`;
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/ai_summaries/${encodeURIComponent(id)}?mask.fieldPaths=markdown`;
}

export const isExpired = (createdAtMs: number, nowMs: number) => nowMs - createdAtMs >= SUMMARY_TTL_HOURS * 60 * 60 * 1000;
