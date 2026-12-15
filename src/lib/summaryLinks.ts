import { collection, deleteDoc, doc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, type QueryDocumentSnapshot, type Timestamp } from "firebase/firestore";
import { auth, db } from "./firebase";
import { isExpired } from "./summary";

// /ai_summaries/{random uuid}: { owner_uid, group_id?, markdown, created_at, updated_at, permanent }.
// Anyone who has the id can read the markdown until the link is turned off (links made before links became
// permanent expire after 24 hours); firestore.rules enforces this. A personal link (no group_id) is listed,
// refreshed and deleted by its owner only; a group's link by any member of that group.
// The owner is stored by Firebase uid, never by email, since the document is readable through the link.

export interface SummaryLink { id: string; createdAt: number; permanent: boolean }

// Whose summary: "me", or "group:<id>".
export type SummaryTarget = string;
export const groupOfTarget = (t: SummaryTarget) => (t.startsWith("group:") ? t.slice("group:".length) : null);

const summaries = collection(db, "ai_summaries");

function uid(): string {
  const u = auth.currentUser?.uid;
  if (!u) throw new Error("Sign in first.");
  return u;
}

const toLink = (d: QueryDocumentSnapshot): SummaryLink & { group: string | null } => {
  const data = d.data();
  const t = data.created_at as Timestamp | null | undefined;
  return { id: d.id, createdAt: t ? t.toMillis() : 0, permanent: data.permanent === true, group: typeof data.group_id === "string" ? data.group_id : null };
};

async function linksFor(target: SummaryTarget): Promise<SummaryLink[]> {
  const group = groupOfTarget(target);
  const q = group ? query(summaries, where("group_id", "==", group)) : query(summaries, where("owner_uid", "==", uid()));
  const snap = await getDocs(q);
  // My own query also finds group links I made; those belong to the group, not to me.
  return snap.docs.map(toLink).filter((l) => l.group === group);
}

const stillWorks = (l: SummaryLink, now: number) => l.permanent || !isExpired(l.createdAt, now);

// The target's link that still works, if any. Expired ones are deleted on the way, so they don't pile up.
export async function currentLink(target: SummaryTarget, now = Date.now()): Promise<SummaryLink | null> {
  const links = await linksFor(target);
  await Promise.all(links.filter((l) => !stillWorks(l, now)).map((l) => deleteDoc(doc(summaries, l.id))));
  return links.filter((l) => stillWorks(l, now)).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}

// A new link replaces any older one, so each person and each group has at most one readable summary.
export async function createLink(target: SummaryTarget, markdown: string): Promise<SummaryLink> {
  await turnOffLinks(target);
  const id = crypto.randomUUID();
  const group = groupOfTarget(target);
  await setDoc(doc(summaries, id), {
    owner_uid: uid(), ...(group ? { group_id: group } : {}), markdown,
    created_at: serverTimestamp(), updated_at: serverTimestamp(), permanent: true,
  });
  return { id, createdAt: Date.now(), permanent: true };
}

export const refreshLink = (id: string, markdown: string) =>
  updateDoc(doc(summaries, id), { markdown, updated_at: serverTimestamp() });

export async function turnOffLinks(target: SummaryTarget): Promise<void> {
  const links = await linksFor(target);
  await Promise.all(links.map((l) => deleteDoc(doc(summaries, l.id))));
}
