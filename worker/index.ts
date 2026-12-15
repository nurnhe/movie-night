// A tiny Cloudflare Worker that serves an "Ask an AI" summary as plain markdown at
// https://<worker>.workers.dev/summary/<uuid>.md, so AI chats whose browsers won't open
// Firestore's API address can still read it. It only reads the one public field the
// Firestore rules already allow (and refuse after 24 hours); it holds no keys or secrets.

export interface Env { FIREBASE_PROJECT_ID: string }

const UUID = /^\/summary\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:\.md)?$/;

const text = (body: string, status: number, type = "text/plain") =>
  new Response(body, {
    status,
    headers: {
      "content-type": `${type}; charset=utf-8`,
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
      "access-control-allow-origin": "*",
    },
  });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") return text("Only GET is supported.\n", 405);
    const match = UUID.exec(new URL(request.url).pathname);
    if (!match) return text("Not found. Summary links look like /summary/<id>.md\n", 404);

    const api = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents/ai_summaries/${match[1]}?mask.fieldPaths=markdown`;
    let res: Response;
    try { res = await fetch(api); } catch { return text("Couldn't reach the database. Try again shortly.\n", 502); }
    // The rules answer 403 for an expired summary and 404 for one that was turned off or never existed.
    if (res.status === 403 || res.status === 404) return text("This summary link has expired or was turned off.\n", 404);
    if (!res.ok) return text("Couldn't read the summary. Try again shortly.\n", 502);

    const doc = (await res.json()) as { fields?: { markdown?: { stringValue?: unknown } } };
    const markdown = doc.fields?.markdown?.stringValue;
    if (typeof markdown !== "string") return text("This summary is empty.\n", 404);
    return text(markdown, 200, "text/markdown");
  },
};
