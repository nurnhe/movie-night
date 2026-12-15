import { useEffect, useMemo, useRef, useState } from "react";
import { buildSummary } from "./summary";
import { createLink, currentLink, refreshLink, turnOffLinks, type SummaryLink } from "./summaryLinks";
import type { Movie } from "./types";

const REFRESH_DELAY_MS = 3000; // a burst of edits (rating, then tagging) becomes one write

// My "Ask an AI" link, if I have one. A permanent link is rewritten whenever my summary changes while the
// app is open, so a chat that has the link always reads the current list. `ready` must wait until the
// whole list has loaded, or a half-loaded list would overwrite the summary.
export function useSummaryLink(ready: boolean, movies: Movie[], me: string) {
  const [link, setLink] = useState<SummaryLink | null | undefined>(undefined); // undefined while checking
  const written = useRef<string | null>(null);
  const markdown = useMemo(() => buildSummary(movies, me, new Date()), [movies, me]);

  useEffect(() => {
    if (!ready) return;
    let active = true;
    currentLink().then((l) => { if (active) setLink(l); }, () => { if (active) setLink(null); });
    return () => { active = false; };
  }, [ready]);

  useEffect(() => {
    if (!ready || !link?.permanent || markdown === written.current) return;
    const timer = setTimeout(() => {
      refreshLink(link.id, markdown).then(
        () => { written.current = markdown; },
        (e) => {
          // Turned off from another device: forget it. Anything else is tried again on the next change.
          if (typeof e === "object" && e && "code" in e && (e.code === "not-found" || e.code === "permission-denied")) setLink(null);
        },
      );
    }, REFRESH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ready, link, markdown]);

  const create = async (permanent: boolean) => {
    const made = await createLink(markdown, permanent);
    written.current = markdown;
    setLink(made);
  };

  const turnOff = async () => {
    await turnOffLinks();
    setLink(null);
  };

  return { link, markdown, create, turnOff };
}
