import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "./index";

const env = { FIREBASE_PROJECT_ID: "demo-proj" };
const ID = "c5993bcf-be0a-41b7-9d61-5d39c04cdfa5";
const get = (path: string, method = "GET") => worker.fetch(new Request(`https://w.example${path}`, { method }), env);

afterEach(() => vi.unstubAllGlobals());

function firestore(status: number, body: unknown) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { calls.push(url); return new Response(JSON.stringify(body), { status }); }));
  return calls;
}

describe("summary worker", () => {
  it("serves the summary's markdown as plain markdown", async () => {
    const calls = firestore(200, { fields: { markdown: { stringValue: "# My movie and TV taste\n" } } });
    const res = await get(`/summary/${ID}.md`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(await res.text()).toBe("# My movie and TV taste\n");
    expect(calls).toEqual([`https://firestore.googleapis.com/v1/projects/demo-proj/databases/(default)/documents/ai_summaries/${ID}?mask.fieldPaths=markdown`]);
  });

  it("works without the .md ending too", async () => {
    firestore(200, { fields: { markdown: { stringValue: "x" } } });
    expect((await get(`/summary/${ID}`)).status).toBe(200);
  });

  it("says a link has expired when the rules refuse it or it's gone", async () => {
    firestore(403, { error: { status: "PERMISSION_DENIED" } });
    const res = await get(`/summary/${ID}.md`);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("expired");
    firestore(404, {});
    expect((await get(`/summary/${ID}.md`)).status).toBe(404);
  });

  it("never asks the database about anything but a well-formed summary id", async () => {
    const calls = firestore(200, {});
    for (const path of ["/", "/summary/abc.md", "/summary/../movies/x", `/summary/${ID.toUpperCase()}.md`, `/x/summary/${ID}.md`]) {
      expect((await get(path)).status).toBe(404);
    }
    expect((await get(`/summary/${ID}.md`, "POST")).status).toBe(405);
    expect(calls).toEqual([]);
  });

  it("reports a database outage instead of an empty page", async () => {
    firestore(500, {});
    expect((await get(`/summary/${ID}.md`)).status).toBe(502);
  });
});
