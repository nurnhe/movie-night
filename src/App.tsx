import { useEffect, useMemo, useRef, useState } from "react";
import { isSignInWithEmailLink, onAuthStateChanged, sendEmailVerification, signInWithEmailLink, signOut as firebaseSignOut, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db, firebaseConfigured, SIGNIN_EMAIL_KEY } from "./lib/firebase";
import { authMessage } from "./lib/authErrors";
import { moveGroupMoviesToMainList, setMyName, useGroups, useMemberDirectory } from "./lib/groups";
import type { Group, Movie, NewMovie } from "./lib/types";
import { useMovies } from "./lib/useMovies";
import { useTmdbRefresh } from "./lib/useTmdbRefresh";
import { useAvailability } from "./lib/useAvailability";
import { useSummaryLinks } from "./lib/useSummaryLink";
import { groupSummaryMovies, summaryMovies } from "./lib/summary";
import { availabilityKey } from "./lib/availability";
import { allTags, emptyFilters, matchesFilters, pickRandom, sortMovies, tagLabel, tagLabels, type Filters, type SortKey } from "./lib/filters";
import { displayName } from "./lib/groupLogic";
import { kindOf, statusOf, type Status } from "./lib/media";
import { SignIn } from "./components/SignIn";
import { AddMovie } from "./components/AddMovie";
import { StarRating } from "./components/StarRating";
import { Suggestions } from "./components/Suggestions";
import { AskAi } from "./components/AskAi";
import { GroupDialog } from "./components/GroupDialog";
import { FiltersBar } from "./components/FiltersBar";
import { MovieCard } from "./components/MovieCard";
import { PickPanel } from "./components/PickPanel";
import { TmdbCredit } from "./components/TmdbCredit";
import { NameEditor } from "./components/NameEditor";
import { InstallApp } from "./components/InstallApp";
import { ThemeSwitch } from "./components/ThemeSwitch";

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [verified, setVerified] = useState(false);
  const [linkError, setLinkError] = useState("");

  useEffect(() => {
    if (!firebaseConfigured) return;
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setVerified(!!u?.emailVerified);
      if (u) setLinkError(""); // don't show a stale link error again after signing out
    });
    const href = window.location.href;
    if (isSignInWithEmailLink(auth, href)) {
      let email: string | null = null;
      try { email = localStorage.getItem(SIGNIN_EMAIL_KEY); } catch { /* storage unavailable */ }
      if (email == null) {
        try { email = window.prompt("Confirm the email you used to sign in"); }
        catch { /* prompt unavailable in this browser context */ }
      }
      window.history.replaceState(null, "", window.location.pathname);
      if (email) {
        signInWithEmailLink(auth, email.trim(), href)
          .then(() => { try { localStorage.removeItem(SIGNIN_EMAIL_KEY); } catch { /* storage unavailable */ } })
          .catch((e) => setLinkError(authMessage(e)));
      }
    }
    return unsubscribe;
  }, []);

  if (!firebaseConfigured) return <Setup />;
  if (user === undefined) return null;
  if (!user) return <SignIn key={linkError} initialError={linkError} />;
  if (!verified) return <VerifyEmail user={user} onVerified={() => setVerified(true)} />;
  return <Queue email={user.email ?? ""} />;
}

function VerifyEmail({ user, onVerified }: { user: User; onVerified: () => void }) {
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [message, setMessage] = useState("");

  async function send() {
    setState("busy");
    setMessage("");
    try {
      await sendEmailVerification(user, { url: window.location.origin + window.location.pathname });
      setState("sent");
    } catch (e) {
      setMessage(authMessage(e));
      setState("idle");
    }
  }

  async function recheck() {
    setMessage("");
    try {
      await user.reload();
      if (!auth.currentUser?.emailVerified) {
        setMessage("Not verified yet. Click the link in the email first, then try again.");
        return;
      }
      await auth.currentUser.getIdToken(true); // the list's access rules read the verified flag from this token
      onVerified();
    } catch (e) {
      setMessage(authMessage(e));
    }
  }

  return (
    <main className="signin">
      <h1 className="brand">Movie Night <span>Queue</span></h1>
      <p className="lede">One more step: confirm that <strong>{user.email}</strong> is your email. You only need to do this once.</p>
      {state === "sent" && <p className="notice">Sent. Open the email, click the link, then come back here.</p>}
      <div className="signin-form">
        <button className="btn primary" onClick={send} disabled={state === "busy"}>
          {state === "busy" ? "Sending…" : state === "sent" ? "Send it again" : "Send verification email"}
        </button>
        <button className="btn" onClick={recheck}>I've clicked the link</button>
        {message && <p className="error">{message}</p>}
      </div>
      <p className="muted small"><button className="linklike" onClick={() => firebaseSignOut(auth)}>Sign out</button></p>
    </main>
  );
}

function Setup() {
  return (
    <main className="signin">
      <h1 className="brand">Movie Night <span>Queue</span></h1>
      <p className="lede">This copy of the app isn't connected to a database yet. Add the <code>VITE_FIREBASE_*</code> settings as described in the README, then rebuild.</p>
    </main>
  );
}

function loadFilters(): Filters {
  try { return { ...emptyFilters, ...JSON.parse(localStorage.getItem("mnq-filters") ?? "{}") }; } catch { return emptyFilters; }
}

const SHARE_KEY = "mnq-share";

function loadShare(): string {
  try { return localStorage.getItem(SHARE_KEY) ?? "all"; } catch { return "all"; }
}

type DialogState = { kind: "create" } | { kind: "edit"; group: Group } | null;

function Queue({ email }: { email: string }) {
  const me = email.toLowerCase();
  const [access, setAccess] = useState<"checking" | "member" | "not-member" | "error">("checking");
  const [accessError, setAccessError] = useState("");
  const { groups } = useGroups(me);
  const groupIds = useMemo(() => groups.map((g) => g.id), [groups]);
  const people = useMemberDirectory(access === "member");
  const { movies, loading, error, live, add, setStatus, remove, syncFromTmdb, addTag, removeTag, rate, share, clearError } = useMovies(access === "member", me, groupIds);
  const [lastShare, setLastShare] = useState(loadShare);
  const [filters, setFilters] = useState<Filters>(loadFilters);
  const [tab, setTab] = useState<Status>("todo");
  const [sort, setSort] = useState<SortKey>("added");
  const [pickId, setPickId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [askingAi, setAskingAi] = useState(false);
  const [rateNextId, setRateNextId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const movedGroupMovies = useRef(false);
  useTmdbRefresh(access === "member" && !loading, movies, syncFromTmdb);
  const availability = useAvailability(access === "member" && !loading, movies);
  const summary = useSummaryLinks(access === "member" && !loading, movies, me, groups);
  // Only unwatched titles are looked up, so a watched one never counts as streaming.
  const servicesOf = (m: Movie) => { const k = availabilityKey(m); return k && !m.watched ? availability[k]?.services : undefined; };

  useEffect(() => {
    getDoc(doc(db, "members", me)).then(
      (snap) => setAccess(snap.exists() ? "member" : "not-member"),
      (e) => { setAccessError(e instanceof Error ? e.message : String(e)); setAccess("error"); },
    );
  }, [me]);
  useEffect(() => { try { localStorage.setItem("mnq-filters", JSON.stringify(filters)); } catch { /* storage unavailable */ } }, [filters]);
  useEffect(() => {
    if (movedGroupMovies.current || access !== "member" || loading || !groups.length) return;
    movedGroupMovies.current = true;
    moveGroupMoviesToMainList(groups.map((g) => g.id), movies).catch(() => { /* tried again next visit */ });
  }, [access, loading, groups, movies]);

  const isKnownAudience = (value: string) => value === "all" || value === "me" || groups.some((g) => `group:${g.id}` === value);
  // A saved filter or share choice can point at a group you've since left, or an older filter option.
  const scope = filters.scope && !isKnownAudience(filters.scope) ? "" : filters.scope;
  const active = useMemo(() => ({ ...filters, scope }), [filters, scope]);
  const defaultShare = isKnownAudience(lastShare) ? lastShare : "all";
  const addMovie = (m: NewMovie, sharedWith: string) => {
    setLastShare(sharedWith);
    try { localStorage.setItem(SHARE_KEY, sharedWith); } catch { /* storage unavailable */ }
    return add(m, sharedWith);
  };
  const knownEmails = useMemo(
    () => [me, ...movies.map((m) => m.added_by), ...groups.flatMap((g) => g.members)],
    [me, movies, groups],
  );
  // Keep selected tags visible even if no movie has them any more, so they can be turned off.
  const tags = useMemo(() => allTags([...movies, { genres: [], tags: filters.tags }]), [movies, filters.tags]);
  const labels = useMemo(() => tagLabels(movies), [movies]);
  // Suggest genres too, so typing "com" offers the existing "Comedy" rather than a new spelling.
  const tagSuggestions = useMemo(() => allTags(movies), [movies]);
  // What to roll from: things nobody has started yet.
  const pool = useMemo(() => movies.filter((m) => statusOf(m) === "todo" && matchesFilters(m, active, servicesOf)), [movies, active, availability]);
  // The list and type choose which titles the tabs count; the other filters narrow what a tab shows.
  const inScope = movies.filter((m) => (!scope || m.shared_with === scope) && (!filters.kind || kindOf(m) === filters.kind));
  const byStatus = (s: Status) => inScope.filter((m) => statusOf(m) === s);
  const todo = byStatus("todo");
  const watching = byStatus("watching");
  const done = byStatus("done");
  const shown = sortMovies(byStatus(tab).filter((m) => matchesFilters(m, active, servicesOf)), sort);
  const pick = movies.find((m) => m.id === pickId && statusOf(m) === "todo") ?? null;

  const availabilityFor = (m: Movie) => { const k = availabilityKey(m); return k && !m.watched ? availability[k] : undefined; };

  const signOut = () => firebaseSignOut(auth);
  const safe = (p: Promise<unknown>) => p.catch(() => { /* surfaced through error */ });
  const changeStatus = (m: Movie, status: Status) => {
    safe(setStatus(m, status));
    setRateNextId(status === "done" && m.ratings[me] == null ? m.id : null);
  };
  const rateNext = movies.find((m) => m.id === rateNextId && m.watched && m.ratings[me] == null) ?? null;

  if (access !== "member") {
    return (
      <main className="signin">
        <h1 className="brand">Movie Night <span>Queue</span></h1>
        {access === "checking" && <p className="muted">Loading…</p>}
        {access === "not-member" && <p className="lede">You're signed in as <strong>{email}</strong>, but this email isn't on the list of people who share it. Ask the owner to add it to the members collection in Firebase.</p>}
        {access === "error" && (
          <>
            <p className="error">Couldn't check your access: {accessError}</p>
            <button className="btn" onClick={() => window.location.reload()}>Try again</button>
          </>
        )}
        {access !== "checking" && <button className="btn" onClick={signOut}>Sign out</button>}
      </main>
    );
  }

  return (
    <div className="wrap">
      <header className="top">
        <h1 className="brand">Movie Night <span>Queue</span></h1>
        <div className="top-right">
          <NameEditor me={me} people={people} onSave={(name) => setMyName(me, name)} />
          <span className="sync"><span className={"dot" + (live ? " live" : "")} />{live ? "Synced" : "Connecting…"}</span>
          <InstallApp />
          <ThemeSwitch />
          <button className="btn ghost small" onClick={signOut}>Sign out</button>
        </div>
      </header>

      {error && <div className="banner" role="alert">That didn't save: {error} <button className="linklike" onClick={clearError}>Dismiss</button></div>}

      <PickPanel
        pick={pick}
        poolSize={pool.length}
        onRoll={() => setPickId(pickRandom(pool, pickId)?.id ?? null)}
        onWatched={() => pick && changeStatus(pick, "done")}
      />

      {rateNext && (
        <div className="notice rate-prompt" role="status">
          <span>How was <strong>{rateNext.title}</strong>?</span>
          <StarRating value={null} onChange={(stars) => { if (stars) safe(rate(rateNext, stars)); setRateNextId(null); }} label={`Rate ${rateNext.title}`} />
          <button className="linklike" onClick={() => setRateNextId(null)}>Later</button>
        </div>
      )}

      <FiltersBar filters={{ ...filters, scope }} onChange={setFilters} tags={tags} groups={groups}
        onNewGroup={() => setDialog({ kind: "create" })} onEditGroup={(group) => setDialog({ kind: "edit", group })} />

      <section className="list-section">
        <div className="listhead">
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === "todo"} onClick={() => setTab("todo")}>To watch <span className="n">{todo.length}</span></button>
            <button role="tab" aria-selected={tab === "watching"} onClick={() => setTab("watching")}>Watching <span className="n">{watching.length}</span></button>
            <button role="tab" aria-selected={tab === "done"} onClick={() => setTab("done")}>Watched <span className="n">{done.length}</span></button>
          </div>
          <div className="listhead-right">
            <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              <option value="added">{tab === "done" ? "Recently watched" : "Recently added"}</option>
              <option value="rating">Highest rated (TMDB)</option>
              <option value="ours">Highest rated by us</option>
              <option value="runtime">Shortest first</option>
              <option value="year">Newest release</option>
              <option value="title">Title A–Z</option>
            </select>
            <button className="btn" onClick={() => setSuggesting(true)}>Suggestions</button>
            <button className="btn" onClick={() => setAskingAi(true)}>Ask an AI</button>
            <button className="btn primary" onClick={() => setAdding(true)}>Add a title</button>
          </div>
        </div>

        <div className="list">
          {loading ? (
            <p className="muted">Loading your list…</p>
          ) : shown.length ? (
            shown.map((m) => (
              <MovieCard key={m.id} movie={m} highlighted={m.id === pickId}
                onStatus={(s) => changeStatus(m, s)} onDelete={() => safe(remove(m))}
                me={me} onRate={(stars) => safe(rate(m, stars))}
                onAddTag={(t) => safe(addTag(m, t))} onRemoveTag={(t) => safe(removeTag(m, t))}
                groups={groups} onShare={(sharedWith) => safe(share(m, sharedWith))} labelFor={(t) => tagLabel(labels, t)}
                nameFor={(e) => displayName(e, people)} streaming={availabilityFor(m)} />
            ))
          ) : (
            <div className="empty">
              {(() => {
                const clear = <button className="linklike" onClick={() => setFilters(emptyFilters)}>Clear filters</button>;
                if (!movies.length) return <><strong>Your list is empty</strong>Add the first title you want to watch. It shows up for everyone it's shared with right away.</>;
                if (!inScope.length) return <><strong>Nothing in this list</strong>Try another list or type, or add a title. {clear}</>;
                if (tab === "done" && !done.length) return <><strong>Nothing watched yet</strong>Mark a title as watched and it moves here.</>;
                if (tab === "watching" && !watching.length) return <><strong>Nothing in progress</strong>Start watching a title and it shows up here.</>;
                if (tab === "todo" && !todo.length) return <><strong>Nothing left to watch</strong>Add another title, or check the Watching and Watched tabs.</>;
                return <><strong>No titles match these filters</strong>Try another list, type or streaming service, a longer length or fewer tags. {clear}</>;
              })()}
            </div>
          )}
        </div>
      </section>

      <TmdbCredit />

      <datalist id="tag-suggestions">{tagSuggestions.map((t) => <option key={t} value={t} />)}</datalist>

      {suggesting && <Suggestions movies={movies} me={me} userEmail={email} groups={groups} defaultShare={defaultShare} onAdd={addMovie} onClose={() => setSuggesting(false)} />}
      {askingAi && (
        <AskAi groups={groups} initialTarget={scope.startsWith("group:") ? scope : "me"}
          countFor={(t) => { const g = summary.groupOf(t); return g ? groupSummaryMovies(movies, g).length : summaryMovies(movies, me).length; }}
          texts={summary.texts} links={summary.links} onCreate={summary.create} onTurnOff={summary.turnOff} onClose={() => setAskingAi(false)} />
      )}
      {adding && <AddMovie existing={movies} userEmail={email} groups={groups} defaultShare={defaultShare} onAdd={addMovie} onClose={() => setAdding(false)} />}
      {dialog && (
        <GroupDialog group={dialog.kind === "edit" ? dialog.group : null} me={me} knownEmails={knownEmails}
          onCreated={(id) => setFilters((f) => ({ ...f, scope: `group:${id}` }))} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}
