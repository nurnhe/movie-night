import { useEffect, useRef, useState } from "react";
import { db } from "../lib/firebase";
import { firestoreMessage } from "../lib/firestoreErrors";
import { REGION, SERVICES, SERVICE_LABELS } from "../lib/availability";
import { projectInstructions, promptForLink, summaryUrl, SUMMARY_TTL_HOURS } from "../lib/summary";
import type { SummaryLink } from "../lib/summaryLinks";

interface Props {
  count: number; // titles in the summary
  markdown: string;
  link: SummaryLink | null | undefined; // undefined while checking
  onCreate: (permanent: boolean) => Promise<void>;
  onTurnOff: () => Promise<void>;
  onClose: () => void;
}

const errorText = (e: unknown) =>
  typeof e === "object" && e && "code" in e && e.code === "permission-denied"
    ? "Firebase's rules don't allow it yet: publish the latest firestore.rules."
    : firestoreMessage(e);

function regionName(code: string): string {
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code; } catch { return code; }
}

const instructionsFor = (url: string) => projectInstructions(url, regionName(REGION), SERVICES.map((s) => SERVICE_LABELS[s]));

function untilText(createdAt: number): string {
  const end = new Date(createdAt + SUMMARY_TTL_HOURS * 60 * 60 * 1000);
  return end.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

export function AskAi({ count, markdown, link, onCreate, onTurnOff, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const projectId = db.app.options.projectId ?? "";
  const url = link ? summaryUrl(projectId, link.id) : "";

  useEffect(() => { dialog.current?.showModal(); }, []);

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setError("");
    } catch {
      setError("Couldn't copy. Your browser blocked the clipboard.");
    }
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setCopied("");
    try { await action(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }

  const make = (permanent: boolean) => run(() => onCreate(permanent));

  return (
    <dialog ref={dialog} className="dialog" onClose={onClose} aria-labelledby="ask-ai-title">
      <button className="dialog-close" onClick={() => dialog.current?.close()} aria-label="Close">×</button>
      <div className="dialog-body ask-ai">
        <h2 id="ask-ai-title">Ask an AI</h2>
        <p className="muted">
          Get recommendations from ChatGPT, Claude or another AI chat. It gets a summary of your {count} title{count === 1 ? "" : "s"}:
          your own ratings, what you've watched and want to watch, and the genres you like. Titles shared only with a group,
          other people's ratings, notes, and your name and email are left out.
        </p>

        <h3 className="ask-ai-step">Copy and paste</h3>
        <p className="muted small">Nothing leaves the app until you paste it into a chat.</p>
        <div className="dialog-actions start">
          <button className="btn primary" onClick={() => copy(markdown, "text")}>{copied === "text" ? "Copied" : "Copy summary"}</button>
        </div>

        <h3 className="ask-ai-step">Or share a link</h3>
        {link === undefined ? (
          <p className="muted small">Checking for a link…</p>
        ) : link ? (
          <>
            <p className="notice small">
              {link.permanent
                ? <><strong>Anyone with this link can read your summary until you turn it off.</strong> It updates by itself whenever you change your list here.</>
                : <><strong>Anyone with this link can read your summary until {untilText(link.createdAt)}.</strong> After that it stops working.</>}
            </p>
            <input type="text" className="ask-ai-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Summary link" />
            <div className="dialog-actions start">
              {link.permanent
                ? <button className="btn primary" onClick={() => copy(instructionsFor(url), "instructions")}>{copied === "instructions" ? "Copied" : "Copy instructions for Claude"}</button>
                : <button className="btn primary" onClick={() => copy(promptForLink(url), "prompt")}>{copied === "prompt" ? "Copied" : "Copy link with a question"}</button>}
              <button className="btn" onClick={() => copy(url, "link")}>{copied === "link" ? "Copied" : "Copy link"}</button>
              <button className="btn" onClick={() => make(link.permanent)} disabled={busy}>New link</button>
              <button className="btn danger" onClick={() => run(onTurnOff)} disabled={busy}>Turn off now</button>
            </div>
            <p className="muted small">
              {link.permanent
                ? "Copy instructions for Claude gives you the link plus directions on how to read it and recommend from it. In Claude, create a project (say, \"Movie picks\"), paste them into its Instructions, then just ask \"what should I watch tonight?\" in any chat there. If the link ever leaks, press New link: the old one stops working at once, and you paste fresh instructions."
                : "The link shows the summary as it was when you made it. Make a new link after rating more titles; it replaces the old one."}
            </p>
          </>
        ) : (
          <>
            <p className="muted small">
              Makes a hard-to-guess web address that an AI chat can read. Anyone who has it can read your summary, so share it only with the chat.
              A 24-hour link stops working by itself. A permanent one keeps working, and stays up to date, until you turn it off.
            </p>
            <div className="dialog-actions start">
              <button className="btn" onClick={() => make(false)} disabled={busy}>{`Make a ${SUMMARY_TTL_HOURS}-hour link`}</button>
              <button className="btn" onClick={() => make(true)} disabled={busy}>Make a permanent link</button>
            </div>
          </>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </dialog>
  );
}
