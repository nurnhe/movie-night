import { collection, deleteDoc, doc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, type Timestamp } from "firebase/firestore";
import { auth, db } from "./firebase";
import { isExpired } from "./summary";

// /ai_summaries/{random uuid}: { owner_uid, markdown, created_at, updated_at, permanent }. Anyone who has the id
// can read the markdown: for 24 hours, or until it's deleted if it's permanent (firestore.rules enforces both).
// Only the owner can list or delete theirs, or refresh a permanent one's text.
// The owner is stored by Firebase uid, never by email, since the document is readable through the link.

export interface SummaryLink { id: string; createdAt: number; permanent: boolean }

const summaries = collection(db, "ai_summaries");

function uid(): string {
  const u = auth.currentUser?.uid;
  if (!u) throw new Error("Sign in first.");
  return u;
}

async function mine(): Promise<SummaryLink[]> {
  const snap = await getDocs(query(summaries, where("owner_uid", "==", uid())));
  return snap.docs.map((d) => {
    const data = d.data();
    const t = data.created_at as Timestamp | null | undefined;
    return { id: d.id, createdAt: t ? t.toMillis() : 0, permanent: data.permanent === true };
  });
}

const stillWorks = (l: SummaryLink, now: number) => l.permanent || !isExpired(l.createdAt, now);

// My link that still works, if any. Expired ones are deleted on the way, so they don't pile up.
export async function currentLink(now = Date.now()): Promise<SummaryLink | null> {
  const links = await mine();
  await Promise.all(links.filter((l) => !stillWorks(l, now)).map((l) => deleteDoc(doc(summaries, l.id))));
  return links.filter((l) => stillWorks(l, now)).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}

// A new link replaces any older one, so only one of my summaries is ever readable.
export async function createLink(markdown: string, permanent: boolean): Promise<SummaryLink> {
  await turnOffLinks();
  const id = crypto.randomUUID();
  await setDoc(doc(summaries, id), { owner_uid: uid(), markdown, created_at: serverTimestamp(), updated_at: serverTimestamp(), permanent });
  return { id, createdAt: Date.now(), permanent };
}

// Only permanent links are refreshed; a 24-hour one stays as it was made.
export const refreshLink = (id: string, markdown: string) =>
  updateDoc(doc(summaries, id), { markdown, updated_at: serverTimestamp() });

export async function turnOffLinks(): Promise<void> {
  const links = await mine();
  await Promise.all(links.map((l) => deleteDoc(doc(summaries, l.id))));
}
