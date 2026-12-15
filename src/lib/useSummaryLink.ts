import { useEffect, useMemo, useRef, useState } from "react";
import { buildGroupSummary, buildSummary } from "./summary";
import { createLink, currentLink, groupOfTarget, refreshLink, turnOffLinks, type SummaryLink, type SummaryTarget } from "./summaryLinks";
import type { Group, Movie } from "./types";

const REFRESH_DELAY_MS = 3000; // a burst of edits (rating, then tagging) becomes one write

type Links = Record<SummaryTarget, SummaryLink | null | undefined>; // undefined while checking

// My "Ask an AI" link and each of my groups' links. A permanent link is rewritten whenever its summary
// changes while the app is open (for a group, by whichever member has it open), so a chat that has the
// link always reads the current list. `ready` must wait until the whole list has loaded, or a half-loaded
// list would overwrite the summary.
export function useSummaryLinks(ready: boolean, movies: Movie[], me: string, groups: Group[]) {
  const [links, setLinks] = useState<Links>({});
  const written = useRef<Record<string, string>>({}); // link id -> markdown last saved
  const groupKey = groups.map((g) => g.id).sort().join(",");

  const texts = useMemo(() => {
    const now = new Date();
    const out: Record<SummaryTarget, string> = { me: buildSummary(movies, me, now) };
    for (const g of groups) out[`group:${g.id}`] = buildGroupSummary(movies, g.id, g.members, now);
    return out;
  }, [movies, me, groups]);

  useEffect(() => {
    if (!ready) return;
    let active = true;
    const targets = ["me", ...(groupKey ? groupKey.split(",").map((id) => `group:${id}`) : [])];
    for (const t of targets) {
      currentLink(t).then((l) => { if (active) setLinks((cur) => ({ ...cur, [t]: l })); },
        () => { if (active) setLinks((cur) => ({ ...cur, [t]: null })); });
    }
    return () => { active = false; };
  }, [ready, groupKey]);

  useEffect(() => {
    if (!ready) return;
    const due = Object.entries(links).filter(([t, l]) => l?.permanent && texts[t] != null && written.current[l.id] !== texts[t]);
    if (!due.length) return;
    const timer = setTimeout(() => {
      for (const [t, l] of due) {
        const text = texts[t];
        refreshLink(l!.id, text).then(
          () => { written.current[l!.id] = text; },
          (e) => {
            // Turned off elsewhere: forget it. Anything else is tried again on the next change.
            if (typeof e === "object" && e && "code" in e && (e.code === "not-found" || e.code === "permission-denied")) {
              setLinks((cur) => (cur[t]?.id === l!.id ? { ...cur, [t]: null } : cur));
            }
          },
        );
      }
    }, REFRESH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ready, links, texts]);

  const create = async (target: SummaryTarget) => {
    const text = texts[target] ?? "";
    const made = await createLink(target, text);
    written.current[made.id] = text;
    setLinks((cur) => ({ ...cur, [target]: made }));
  };

  const turnOff = async (target: SummaryTarget) => {
    await turnOffLinks(target);
    setLinks((cur) => ({ ...cur, [target]: null }));
  };

  return { links, texts, create, turnOff, groupOf: groupOfTarget };
}
