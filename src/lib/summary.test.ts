import { describe, expect, it } from "vitest";
import { buildSummary, genreStats, isExpired, MAX_SUMMARY_CHARS, projectInstructions, promptForLink, summaryMovies, summaryUrl } from "./summary";
import type { Movie } from "./types";

const ME = "me@x.com";
const movie = (over: Partial<Movie>): Movie => ({
  id: "1", media_type: "movie", anime: false, tmdb_id: 10, imdb_id: null, title: "T", year: 2020, runtime: 100,
  seasons: null, episodes: null, series_status: null, genres: [], tags: [], ratings: {}, rating: 7, vote_count: 1,
  poster_path: null, overview: null, note: null, added_by: null, watched: false, watching: false, watched_at: null,
  created_at: "2026-01-01T00:00:00Z", tmdb_synced_at: null, shared_with: "all", owner: null, ...over,
});
const now = new Date("2026-12-15T12:00:00Z");

describe("summaryMovies", () => {
  it("keeps everyone's titles and my private ones, never group titles or someone else's private ones", () => {
    const list = [
      movie({ id: "a" }), movie({ id: "b", shared_with: "me", owner: ME }),
      movie({ id: "c", shared_with: "me", owner: "other@x.com" }), movie({ id: "d", shared_with: "group:g1", owner: ME }),
    ];
    expect(summaryMovies(list, ME).map((m) => m.id)).toEqual(["a", "b"]);
  });
});

describe("buildSummary", () => {
  const list = [
    movie({ id: "1", title: "Paddington 2", year: 2017, runtime: 104, genres: ["Comedy", "Family"], tags: ["cozy"], watched: true, watched_at: "2026-11-01", ratings: { [ME]: 5, "friend@x.com": 2 } }),
    movie({ id: "2", title: "Oppenheimer", year: 2023, runtime: 180, genres: ["Drama", "History"], watched: true, watched_at: "2026-11-02", ratings: { [ME]: 2.5 } }),
    movie({ id: "3", title: "Frieren", media_type: "tv", anime: true, runtime: 24, genres: ["Fantasy"], watching: true }),
    movie({ id: "4", title: "Dune", genres: ["Sci-Fi"], note: "secret note" }),
    movie({ id: "5", title: "Group Only Film", shared_with: "group:g1", owner: ME }),
    movie({ id: "6", title: "Seen, no stars", watched: true, ratings: { "friend@x.com": 4 } }),
  ];
  const text = buildSummary(list, ME, now);

  it("puts each title in the right section, with only my own rating", () => {
    expect(text).toContain("## Watched and rated (highest first)\n\n- 5/5 · Paddington 2 (2017, Movie, 1h 44m) · Comedy, Family · tags: cozy\n- 2.5/5 · Oppenheimer");
    expect(text).toContain("## Watched, not rated\n\n- Seen, no stars");
    expect(text).toContain("## Watching now\n\n- Frieren (2020, Anime, 24m per episode) · Fantasy");
    expect(text).toContain("## Want to watch\n\n- Dune");
    expect(text).toContain("Rated 2 titles, average 3.8/5.");
    expect(text).toContain("2026-12-15");
  });

  it("leaves out group titles, notes, other people's ratings and emails", () => {
    expect(text).not.toContain("Group Only Film");
    expect(text).not.toContain("secret note");
    expect(text).not.toContain("@x.com");
    expect(text).not.toContain("2/5 · Paddington");
  });

  it("copes with an empty list", () => {
    expect(buildSummary([], ME, now)).toContain("No ratings yet.");
  });

  it("stays under the size the rules allow", () => {
    const many = Array.from({ length: 5000 }, (_, i) => movie({ id: String(i), title: `A rather long movie title number ${i}`, genres: ["Drama", "Comedy", "Thriller"], tags: ["one", "two"] }));
    const big = buildSummary(many, ME, now);
    expect(big.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
    expect(big).toContain("(List cut short.)");
  });
});

describe("genreStats", () => {
  it("ranks genres by my average rating and needs two ratings to count one", () => {
    const stats = genreStats([
      { genres: ["Comedy", "Drama"], stars: 5 }, { genres: ["Comedy"], stars: 4 },
      { genres: ["Drama"], stars: 1 }, { genres: ["Horror"], stars: 5 },
    ]);
    expect(stats.map((s) => [s.genre, s.mean, s.count])).toEqual([["Comedy", 4.5, 2], ["Drama", 3, 2]]);
  });
});

describe("links", () => {
  it("point at the summary's markdown through Firestore's public REST address", () => {
    expect(summaryUrl("my-proj", "abc")).toBe("https://firestore.googleapis.com/v1/projects/my-proj/databases/(default)/documents/ai_summaries/abc?mask.fieldPaths=markdown");
    expect(promptForLink("https://x")).toContain("https://x");
  });
  it("build project instructions around the link, with streaming services when we have some", () => {
    const text = projectInstructions("https://x/abc", "Serbia", ["Netflix", "HBO Max"]);
    expect(text).toContain("are at:\nhttps://x/abc\n");
    expect(text).toContain("I'm in Serbia and have Netflix and HBO Max.");
    expect(text).toContain("fields.markdown.stringValue");
    expect(projectInstructions("https://x/abc", "Serbia", [])).not.toContain("I'm in");
  });
  it("expire after 24 hours", () => {
    const made = Date.parse("2026-12-15T00:00:00Z");
    expect(isExpired(made, made + 23 * 3600_000)).toBe(false);
    expect(isExpired(made, made + 24 * 3600_000)).toBe(true);
  });
});
