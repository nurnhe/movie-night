import { useEffect, useRef, useState } from "react";
import { db } from "../lib/firebase";
import { firestoreMessage } from "../lib/firestoreErrors";
import { REGION, SERVICES, SERVICE_LABELS } from "../lib/availability";
import { projectInstructions, summaryUrl, SUMMARY_TTL_HOURS } from "../lib/summary";
import type { SummaryLink, SummaryTarget } from "../lib/summaryLinks";
import type { Group } from "../lib/types";

interface Props {
  groups: Group[];
  initialTarget: SummaryTarget; // "me" or "group:<id>"
  countFor: (target: SummaryTarget) => number; // titles in that summary
  texts: Record<SummaryTarget, string>;
  links: Record<SummaryTarget, SummaryLink | null | undefined>; // undefined while checking
  onCreate: (target: SummaryTarget) => Promise<void>;
  onTurnOff: (target: SummaryTarget) => Promise<void>;
  onClose: () => void;
}

const errorText = (e: unknown) =>
  typeof e === "object" && e && "code" in e && e.code === "permission-denied"
    ? "Firebase's rules don't allow it yet: publish the latest firestore.rules."
    : firestoreMessage(e);

function regionName(code: string): string {
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code; } catch { return code; }
}

const instructionsFor = (url: string, group: boolean) => projectInstructions(url, regionName(REGION), SERVICES.map((s) => SERVICE_LABELS[s]), group);

function untilText(createdAt: number): string {
  const end = new Date(createdAt + SUMMARY_TTL_HOURS * 60 * 60 * 1000);
  return end.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

export function AskAi({ groups, initialTarget, countFor, texts, links, onCreate, onTurnOff, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<SummaryTarget>(initialTarget);
  const group = groups.find((g) => `group:${g.id}` === target) ?? null;
  const count = countFor(target);
  const markdown = texts[target] ?? "";
  const link = links[target];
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

  const make = () => run(() => onCreate(target));

  return (
    <dialog ref={dialog} className="dialog" onClose={onClose} aria-labelledby="ask-ai-title">
      <button className="dialog-close" onClick={() => dialog.current?.close()} aria-label="Close">×</button>
      <div className="dialog-body ask-ai">
        <h2 id="ask-ai-title">Ask an AI</h2>
        {groups.length > 0 && (
          <label className="ask-ai-target">
            <span>Summary of</span>
            <select value={target} onChange={(e) => { setTarget(e.target.value); setCopied(""); setError(""); }}>
              <option value="me">My taste</option>
              {groups.map((g) => <option key={g.id} value={`group:${g.id}`}>{g.name} (group)</option>)}
            </select>
          </label>
        )}
        {group ? (
          <p className="muted">
            Get picks for <strong>{group.name}</strong> to watch together. The summary covers the group's {count} title{count === 1 ? "" : "s"} (shared
            with everyone or with this group) and each member's ratings, labelled Person A, B, C… Names, emails, notes and private titles are left out.
            Anyone in the group sees the same link and can turn it off.
          </p>
        ) : (
          <p className="muted">
            Get recommendations from ChatGPT, Claude or another AI chat. It gets a summary of your {count} title{count === 1 ? "" : "s"}:
            your own ratings, what you've watched and want to watch, and the genres you like. Titles shared only with a group,
            other people's ratings, notes, and your name and email are left out.
          </p>
        )}

        <h3 className="ask-ai-step">Copy and paste</h3>
        <p className="muted small">Nothing leaves the app until you paste it into a chat.</p>
        <div className="dialog-actions start">
          <button className="btn primary" onClick={() => copy(markdown, "text")}>{copied === "text" ? "Copied" : "Copy summary"}</button>
        </div>

        <h3 className="ask-ai-step">Or give Claude a link</h3>
        {link === undefined ? (
          <p className="muted small">Checking for a link…</p>
        ) : link ? (
          <>
            <p className="notice small">
              {link.permanent
                ? <><strong>Anyone with this link can read {group ? "the group's" : "your"} summary until {group ? "someone in the group turns" : "you turn"} it off.</strong> It updates by itself whenever {group ? "anyone in the group changes" : "you change"} the list here.</>
                : <><strong>This is an older link that stops working {untilText(link.createdAt)} and doesn't update.</strong> Press New link for one that stays up to date.</>}
            </p>
            <input type="text" className="ask-ai-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Summary link" />
            <div className="dialog-actions start">
              <button className="btn primary" onClick={() => copy(instructionsFor(url, !!group), "instructions")}>{copied === "instructions" ? "Copied" : "Copy instructions for Claude"}</button>
              <button className="btn" onClick={() => copy(url, "link")}>{copied === "link" ? "Copied" : "Copy link"}</button>
              <button className="btn" onClick={make} disabled={busy}>New link</button>
              <button className="btn danger" onClick={() => run(() => onTurnOff(target))} disabled={busy}>Turn off</button>
            </div>
            <p className="muted small">
              In Claude, create a project (say, "Movie picks"), paste the instructions into its Instructions, then just ask "what should I watch tonight?" in any chat there.
              If the link ever leaks, press New link: the old one stops working at once, and you paste fresh instructions.
            </p>
          </>
        ) : (
          <>
            <p className="muted small">
              Makes a hard-to-guess web address that Claude can read, so you can set it up once and ask for picks any time.
              It updates by itself whenever you change your list here. Anyone who has it can read your summary, so share it only with the chat. You can turn it off any time.
            </p>
            <div className="dialog-actions start">
              <button className="btn" onClick={make} disabled={busy}>{busy ? "Making…" : "Make a link"}</button>
            </div>
          </>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </dialog>
  );
}
