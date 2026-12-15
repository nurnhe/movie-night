import { collection, deleteDoc, doc, getDocs, query, serverTimestamp, setDoc, where, type Timestamp } from "firebase/firestore";
import { auth, db } from "./firebase";
import { isExpired } from "./summary";

// /ai_summaries/{random uuid}: { owner_uid, markdown, created_at }. Anyone who has the id can read
// the markdown for 24 hours (firestore.rules refuses it after that); only the owner can list or delete.
// The owner is stored by Firebase uid, never by email, since the document is readable through the link.

export interface SummaryLink { id: string; createdAt: number }

const summaries = collection(db, "ai_summaries");

function uid(): string {
  const u = auth.currentUser?.uid;
  if (!u) throw new Error("Sign in first.");
  return u;
}

async function mine(): Promise<SummaryLink[]> {
  const snap = await getDocs(query(summaries, where("owner_uid", "==", uid())));
  return snap.docs.map((d) => {
    const t = d.data().created_at as Timestamp | null | undefined;
    return { id: d.id, createdAt: t ? t.toMillis() : 0 };
  });
}

// My link that still works, if any. Expired ones are deleted on the way, so they don't pile up.
export async function currentLink(now = Date.now()): Promise<SummaryLink | null> {
  const links = await mine();
  const live = links.filter((l) => !isExpired(l.createdAt, now)).sort((a, b) => b.createdAt - a.createdAt);
  await Promise.all(links.filter((l) => isExpired(l.createdAt, now)).map((l) => deleteDoc(doc(summaries, l.id))));
  return live[0] ?? null;
}

// A new link replaces any older one, so only one of my summaries is ever readable.
export async function createLink(markdown: string): Promise<SummaryLink> {
  await turnOffLinks();
  const id = crypto.randomUUID();
  await setDoc(doc(summaries, id), { owner_uid: uid(), markdown, created_at: serverTimestamp() });
  return { id, createdAt: Date.now() };
}

export async function turnOffLinks(): Promise<void> {
  const links = await mine();
  await Promise.all(links.map((l) => deleteDoc(doc(summaries, l.id))));
}
