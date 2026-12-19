import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";

import { ButtonPrimitive } from "@lmaa/ui";

import { NoticeCard } from "@/components/NoticeCard";
import { fetchJson } from "@/lib/fetch-json";
import { buttonBaseClass, buttonFilledClass, errorClass } from "@/lib/form-styles";
import { getLikedShopIds, saveLikedShopIds } from "@/lib/liked-shops";
import { shopDetailPath } from "@/lib/shop-detail-path";
import { SUPPORT_PROMPT_STORAGE_KEY } from "@/lib/support-prompt-store";

import {
  changes,
  downloadShopData,
  draftOf,
  operator,
  OperatorError,
  payload,
  readLogo,
  type Draft,
  type EditorSnapshot,
  type Saved,
} from "./editor";
import { Passkeys, signIn, supported, type KeyList } from "./Passkeys";
import { Field, ShopFields, type CategoryOption } from "./ShopFields";
import "./operator.css";

const actionRow = "flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:justify-end";
const primary = buttonBaseClass + " " + buttonFilledClass;
const sessionAction = `${buttonBaseClass} justify-center border border-[var(--ds-btn-neutral-border)] text-[var(--ds-btn-neutral-text)] hover:border-[var(--ds-btn-neutral-hover-border)] hover:bg-[var(--ds-btn-neutral-hover-bg)] focus:ring-2 focus:ring-[var(--ds-focus-ring)] disabled:opacity-60`;
type Stage =
  | "editorial-ended"
  | "loading"
  | "request"
  | "code"
  | "offer"
  | "manage"
  | "edit"
  | "confirm"
  | "retry"
  | "delete"
  | "deleted"
  | "uncertain";
interface Session {
  editorial: boolean;
  base: EditorSnapshot;
  draft: Draft;
  categories: CategoryOption[];
}
const unavailable = "Der Shop-Zugang ist derzeit nicht erreichbar. Bitte versuche es erneut.";
const deletionRecord =
  "Ein Sperrvermerk bleibt dauerhaft gespeichert, damit der Shop nicht erneut eingereicht werden kann. " +
  "Er enthält die Shop-ID, den Shopnamen, die zuletzt von der Redaktion bestätigte URL in normalisierter Form und ihren Vergleichsschlüssel. " +
  "Auch Art und Zeitpunkt der Löschung sowie der öffentliche Grund bleiben gespeichert. " +
  "Der Sperrvermerk enthält keine Kontaktadresse. Bei einer erneuten Einreichung erscheint nur der Hinweis „Dieser Shop wurde auf Wunsch des Shopbetreibers entfernt.“";

// Keep DOM and tab order intact across breakpoints. Each card contributes its
// own height only to the cards below it in the same column.
function observeCards(fieldset: HTMLFieldSetElement | null) {
  if (!fieldset || typeof ResizeObserver === "undefined") return;
  const cards = fieldset.querySelectorAll<HTMLElement>(":scope > section");
  const heights = new Map<Element, number>();
  const observer = new ResizeObserver((entries) => {
    for (const entry of entries) heights.set(entry.target, entry.contentRect.height);
    if (heights.size !== cards.length) return;
    const columns = [0, 0];
    cards.forEach((card, index) => {
      const column = index % 2;
      if (index >= 2) {
        card.style.setProperty(
          "--operator-top",
          `calc(${columns[column]}px + ${Math.floor(index / 2)} * var(--operator-gap))`,
        );
      }
      columns[column] += heights.get(card)!;
    });
    fieldset.dataset.flow = "ready";
  });
  cards.forEach((card) => observer.observe(card));
  return () => observer.disconnect();
}

function forgetShop(id: number, slug: string) {
  const liked = getLikedShopIds();
  try {
    if (liked.delete(String(id))) saveLikedShopIds(liked);
    const raw = localStorage.getItem(SUPPORT_PROMPT_STORAGE_KEY);
    const store = raw && JSON.parse(raw);
    if (store?.lastShopSlug === slug)
      localStorage.setItem(
        SUPPORT_PROMPT_STORAGE_KEY,
        JSON.stringify({ ...store, lastShopSlug: null }),
      );
    return true;
  } catch {
    return false;
  }
}

export default function OperatorEditor({ id }: { id: number }) {
  const [stage, setStage] = useState<Stage>("loading");
  const [session, setSession] = useState<Session | null>(null);
  const [keys, setKeys] = useState<KeyList["keys"]>([]);
  function closeKeys() {
    setStage("edit");
    setError("");
    setNotice("");
  }
  function passkeyTask(task: () => Promise<void>) {
    void run(async () => {
      try {
        await task();
      } catch (reason) {
        if (reason instanceof OperatorError) {
          if (reason.status === 401) {
            expired();
            setNotice("Bitte melde dich erneut an. Deine Eingaben bleiben in diesem Tab erhalten.");
          }
          throw reason;
        }
        setError(
          stage === "request"
            ? "Anmeldung mit Passkey nicht abgeschlossen. Versuche es erneut oder nutze den E-Mail-Code."
            : "Passkey-Aktion nicht abgeschlossen. Bitte versuche es erneut.",
        );
      }
    });
  }
  async function showKeys(offer: boolean) {
    const result = await operator<KeyList>(id, "passkeys", { action: "list" });
    if (offer && result.keys.length) return;
    setKeys(result.keys);
    setStage(offer ? "offer" : "manage");
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [stale, setStale] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const entryActions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (resetKey) entryActions.current?.focus({ preventScroll: true });
  }, [resetKey]);
  const logo = session?.draft.logo;
  const needsPreview = Boolean(logo && !logo.startsWith("data:") && !preview);
  const [challenge, setChallenge] = useState("");
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const warning = useRef<HTMLHeadingElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (stage === "delete") warning.current?.focus();
    if (stage === "edit" && restoreFocus.current) {
      restoreFocus.current = false;
      deleteTrigger.current?.focus();
    }
  }, [stage]);
  const token = useRef("");
  const feedback = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (error || notice) feedback.current?.focus();
  }, [error, notice]);

  const dirty =
    stage !== "uncertain" &&
    session !== null &&
    Object.keys(changes(session.base, session.draft)).length > 0;
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const editorialToken = useRef<string | undefined>(undefined);
  function endEditorial(message: string) {
    editorialToken.current = undefined;
    setSession(null);
    setPreview(null);
    setStage("editorial-ended");
    if (message) setError(message + " Bitte erneut im Dashboard öffnen.");
    else setNotice("Redaktionszugang beendet.");
  }
  function expired() {
    if (editorialToken.current) {
      endEditorial("Der Redaktionszugang ist abgelaufen.");
      return;
    }
    setStage("request");
    setNotice(
      session
        ? "Dein Zugang ist abgelaufen. Deine Eingaben bleiben in diesem Tab erhalten. Bitte melde dich erneut an."
        : "",
    );
  }
  async function load() {
    let base: EditorSnapshot;
    try {
      base = await operator<EditorSnapshot>(id, "", undefined, editorialToken.current);
    } catch (reason) {
      if (reason instanceof OperatorError && reason.status === 401) {
        expired();
        return;
      }
      throw reason;
    }
    const editorial = Boolean(editorialToken.current);
    const categories = await fetchJson<CategoryOption[]>(
      "/categories",
      editorial ? { credentials: "omit" } : undefined,
    );
    const edits = session ? changes(session.base, session.draft) : {};
    setSession({ editorial, base, categories, draft: { ...draftOf(base), ...edits } });
    setStage("edit");
    setStale(false);
    if (session)
      setNotice(
        base.revision !== session.base.revision
          ? "Der Eintrag hat sich geändert. Deine bearbeiteten Felder stehen jetzt im aktuellen Eintrag. Bitte prüfe sie vor dem Speichern."
          : "Deine Eingaben sind wieder da. Bitte prüfe sie vor dem Speichern.",
      );
  }

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (reason) {
      setError(reason instanceof OperatorError ? reason.message : unavailable);
    } finally {
      setBusy(false);
    }
  }
  function open() {
    void run(async () => {
      try {
        await load();
      } catch (reason) {
        setStage("retry");
        throw reason;
      }
    });
  }
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (location.hash.startsWith("#editorial") || history.state?.editorialShop === id) {
      const ticket = /^#editorial=([a-f0-9]{64})$/.exec(location.hash)?.[1];
      // Persist only the mode so reload cannot silently switch to a cookie session.
      history.replaceState(
        { ...history.state, editorialShop: id },
        "",
        location.pathname + location.search,
      );
      if (!ticket) {
        endEditorial("Der Redaktionszugang ist ungültig oder abgelaufen.");
        return;
      }
      void run(async () => {
        try {
          const result = await operator<{ token: string }>(id, "editorial", { ticket });
          if (typeof result.token !== "string" || !/^[a-f0-9]{64}$/.test(result.token))
            throw new Error("Invalid token");
          editorialToken.current = result.token;
          await load();
        } catch (reason) {
          endEditorial(
            reason instanceof OperatorError
              ? reason.status === 401
                ? "Der Redaktionszugang ist ungültig oder abgelaufen. Fehler-ID " +
                  reason.error.errorId
                : reason.message
              : "Der Redaktionszugang konnte nicht geöffnet werden.",
          );
        }
      });
      return;
    }
    if (location.hash) {
      token.current = location.hash.slice(1);
      history.replaceState(history.state, "", location.pathname + location.search);
      if (/^[a-f0-9]{64}$/.test(token.current)) setStage("confirm");
      else {
        setStage("request");
        setError("Der Bestätigungslink ist ungültig.");
      }
    } else open();
  }, []);

  const codeInput = useRef<HTMLInputElement>(null);
  function request() {
    void run(async () => {
      await operator(id, "request");
      if (codeInput.current) codeInput.current.value = "";
      setStage("code");
      setNotice(
        "Wenn der Zugang verfügbar ist, erhält die hinterlegte Kontaktadresse einen Code. Er gilt zehn Minuten in diesem Browser.",
      );
    });
  }
  function confirm() {
    void run(async () => {
      try {
        await operator(id, "confirm", { token: token.current });
      } catch (reason) {
        if (reason instanceof OperatorError && reason.status === 401) {
          setError(
            "Der Bestätigungslink ist ungültig oder abgelaufen. Bitte ändere die Kontaktadresse erneut. Fehler-ID " +
              reason.error.errorId,
          );
          setStage("request");
          return;
        }
        throw reason;
      }
      token.current = "";
      setStage("request");
      setNotice(
        "Die neue Kontaktadresse ist bestätigt. Bitte fordere zum Bearbeiten einen neuen Code an.",
      );
    });
  }
  function logout() {
    if (dirty && !window.confirm("Ungespeicherte Eingaben verwerfen und abmelden?")) return;
    void run(async () => {
      if (editorialToken.current) {
        try {
          await operator(id, "logout", undefined, editorialToken.current);
          endEditorial("");
        } catch {
          endEditorial(
            "Der lokale Redaktionszugang wurde beendet. Die Abmeldung am Server konnte nicht bestätigt werden.",
          );
        }
        return;
      }
      await operator(id, "logout");
      setSession(null);
      setPreview(null);
      setStale(false);
      setStage("request");
      setNotice("Du bist abgemeldet.");
    });
  }
  function cancelDeletion() {
    if (busy) return;
    setError("");
    setNotice("");
    setChallenge("");
    restoreFocus.current = true;
    setStage("edit");
  }
  function download() {
    if (!session || busy) return;
    void run(async () => {
      try {
        await downloadShopData(id, editorialToken.current);
        setNotice("Der Download deiner gespeicherten Shopdaten wurde gestartet.");
      } catch (reason) {
        if (reason instanceof OperatorError) {
          if (reason.status === 401) {
            setChallenge("");
            expired();
            return;
          }
          throw reason;
        }
        setError("Die ZIP-Datei konnte nicht erstellt werden. Bitte versuche es erneut.");
      }
    });
  }
  const downloadButton = (
    <button type="button" className={sessionAction} disabled={busy} onClick={download}>
      Shopdaten herunterladen (ZIP)
    </button>
  );
  function deletion(code?: string) {
    if (!session || busy) return;
    const { revision } = session.base;
    void run(async () => {
      try {
        if (code === undefined) {
          const result = await operator<{ challenge: string }>(id, "delete-request", { revision });
          if (!/^[a-f0-9]{64}$/.test(result.challenge)) throw new Error("Missing challenge");
          setChallenge(result.challenge);
          setNotice(
            "Der Löschcode wurde an die hinterlegte Kontaktadresse gesendet. Er gilt fünf Minuten in diesem Tab.",
          );
          return;
        }
        const result = await operator<{ deleted: boolean }>(id, "delete", {
          revision,
          challenge,
          code,
          confirmed: true,
        });
        if (result.deleted !== true) throw new Error("Deletion unconfirmed");
        setSession(null);
        setChallenge("");
        setPreview(null);
        setStage("deleted");
        setNotice(
          "Dein Eintrag wurde dauerhaft gelöscht. " +
            deletionRecord +
            " Sicherungskopien und bereits verschickte Nachrichten sind davon ausgenommen.",
        );
        if (!forgetShop(id, session.base.slug))
          setError("Lokale Merker in diesem Browser konnten nicht vollständig entfernt werden.");
      } catch (reason) {
        if (code !== undefined && (!(reason instanceof OperatorError) || reason.status >= 500)) {
          setChallenge("");
          setStage("uncertain");
          setError(
            "Wir konnten die Löschung nicht bestätigen. Bitte prüfe den öffentlichen Eintrag oder wende dich an die Redaktion." +
              (reason instanceof OperatorError ? " Fehler-ID " + reason.error.errorId : ""),
          );
          return;
        }
        if (reason instanceof OperatorError) {
          if (reason.status === 401) {
            setChallenge("");
            setError(reason.message);
            expired();
            return;
          }
          if (reason.error.code === "OPERATOR_STALE") {
            setChallenge("");
            setStale(true);
            setStage("edit");
          }
        }
        throw reason;
      }
    });
  }
  function previewLogo() {
    if (!logo || busy) return;
    if (!/^https:\/\//i.test(logo)) {
      setError("Bitte gib eine direkte HTTPS-Bildadresse an.");
      return;
    }
    void run(async () => {
      try {
        const result = await operator<{ logo: string }>(
          id,
          "logo-preview",
          { source: logo },
          editorialToken.current,
        );
        if (!result.logo?.startsWith("data:image/webp;base64,")) {
          setError("Die Logo-Vorschau konnte nicht geladen werden.");
          return;
        }
        setPreview(result.logo);
      } catch (reason) {
        if (reason instanceof OperatorError && reason.status === 401) {
          expired();
          return;
        }
        throw reason;
      }
    });
  }
  function update(patch: Partial<Draft>) {
    if ("logo" in patch) setPreview(null);
    setSession((current) => current && { ...current, draft: { ...current.draft, ...patch } });
    setNotice("");
    setError("");
  }
  function resetDraft() {
    if (!session || busy) return;
    setSession({ ...session, draft: draftOf(session.base) });
    setPreview(null);
    setError("");
    setNotice("");
    // Recreate native file/validation state and incomplete social rows, too.
    setResetKey((key) => key + 1);
  }
  async function save() {
    if (!session) return;
    let body;
    try {
      body = payload(session.base, session.draft, session.editorial);
    } catch (reason) {
      setError((reason as Error).message);
      return;
    }
    try {
      const saved = await operator<Saved>(id, "", body, editorialToken.current);
      setPreview(null);
      const draft = draftOf(saved);
      if (saved.contactError) {
        // A pending link may already have arrived. Resending it on an unrelated
        // edit would invalidate it. Only keep a failed address for a retry.
        if (!saved.contactPending) draft.contactEmail = session.draft.contactEmail;
        setError(saved.contactError.message + " Fehler-ID " + saved.contactError.errorId);
      } else
        setNotice(
          body.contactEmail && saved.contactPending
            ? "Deine Änderungen sind gespeichert."
            : "Deine Änderungen sind veröffentlicht.",
        );
      setSession({ ...session, base: saved, draft });
    } catch (reason) {
      if (reason instanceof OperatorError) {
        if (reason.status === 401) {
          expired();
          return;
        }
        if (reason.error.code === "OPERATOR_STALE") setStale(true);
      }
      throw reason;
    }
  }
  return (
    <div
      className="operator-editor grid grid-cols-1 gap-5 text-[var(--ds-text)] [overflow-wrap:anywhere]"
      aria-busy={busy}
      onKeyDown={(event) => {
        if (stage === "delete" && event.key === "Escape") cancelDeletion();
      }}
    >
      <div ref={feedback} tabIndex={-1} className="empty:hidden">
        {notice && (
          <div role="status">
            <NoticeCard inset tone="success">
              {notice}
            </NoticeCard>
          </div>
        )}
        {error && (
          <p role="alert" className={errorClass}>
            {error}
          </p>
        )}
      </div>
      {stage === "loading" && <p role="status">Zugang wird geprüft …</p>}
      {stage === "retry" && (
        <button type="button" className={primary} disabled={busy} onClick={open}>
          Erneut laden
        </button>
      )}
      {stage === "confirm" && (
        <>
          <NoticeCard inset>
            Mit der Bestätigung erhält die neue E-Mail-Adresse den Shop-Zugang. Bestehende Sitzungen
            enden und bisherige Passkeys werden entfernt.
          </NoticeCard>
          <button type="button" className={primary} disabled={busy} onClick={confirm}>
            E-Mail-Adresse bestätigen
          </button>
        </>
      )}
      {stage === "request" && (
        <>
          <NoticeCard inset>
            {supported()
              ? "Um deinen Shop zu bearbeiten, melde dich mit deinem Passkey an oder fordere einen Einmalcode für die hinterlegte Kontaktadresse an."
              : "Um deinen Shop zu bearbeiten, fordere einen Einmalcode für die hinterlegte Kontaktadresse an."}
          </NoticeCard>
          <div className="flex flex-wrap gap-2">
            {supported() && (
              <button
                type="button"
                className={primary}
                disabled={busy}
                onClick={() =>
                  passkeyTask(async () => {
                    await signIn(id);
                    await load();
                  })
                }
              >
                Mit Passkey anmelden
              </button>
            )}
            <button
              type="button"
              className={supported() ? sessionAction : primary}
              disabled={busy}
              onClick={request}
            >
              {supported() ? "Einmalcode per E-Mail anfordern" : "Code anfordern"}
            </button>
            <button
              type="button"
              className={buttonBaseClass}
              disabled={busy}
              onClick={() => {
                setError("");
                setNotice("");
                setStage("code");
              }}
            >
              Ich habe schon einen Code
            </button>
          </div>
        </>
      )}
      {stage === "code" && (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const code = new FormData(event.currentTarget).get("code");
            if (typeof code !== "string" || busy) return;
            void run(async () => {
              await operator(id, "verify", { code });
              try {
                await load();
              } catch (reason) {
                setStage("retry");
                throw reason;
              }
              if (supported()) await showKeys(true);
            });
          }}
        >
          <Field
            label="Achtstelliger Einmalcode"
            ref={codeInput}
            inputMode="numeric"
            name="code"
            autoComplete="one-time-code"
            pattern="[0-9]{8}"
            maxLength={8}
            required
          />
          <div className="flex flex-wrap gap-2">
            <button className={primary} disabled={busy} type="submit">
              Code prüfen
            </button>
            <button className={buttonBaseClass} disabled={busy} type="button" onClick={request}>
              Code erneut senden
            </button>
          </div>
        </form>
      )}
      {stage === "uncertain" && session && (
        <a
          href={shopDetailPath(session.base.slug)}
          className="underline"
          target="_blank"
          rel="noopener noreferrer"
        >
          Öffentlichen Eintrag prüfen
        </a>
      )}
      {stage === "delete" && session && (
        <section aria-labelledby="delete-title" className="grid gap-4">
          <h2 id="delete-title" tabIndex={-1} ref={warning} className="font-semibold">
            Shop „{session.base.name}“ endgültig löschen?
          </h2>
          <NoticeCard inset>
            Wir löschen den Eintrag für {session.base.url} dauerhaft. Das lässt sich nicht
            rückgängig machen. Alle Sitzungen enden. {deletionRecord} Sicherungskopien und bereits
            verschickte Nachrichten sind davon ausgenommen.
          </NoticeCard>
          {!challenge && (
            <div className="grid gap-2 sm:justify-items-start">
              <p>
                Du kannst deine gespeicherten Shopdaten vor dem Löschen herunterladen oder diesen
                Schritt überspringen.
              </p>
              {downloadButton}
            </div>
          )}
          <p>Zur Sicherheit brauchst du einen neuen Löschcode für {session.base.contactEmail}.</p>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              const code = new FormData(event.currentTarget).get("code");
              if (challenge && typeof code === "string") deletion(code);
            }}
          >
            {challenge && (
              <Field
                key={challenge}
                label="Achtstelliger Löschcode"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{8}"
                maxLength={8}
                required
                disabled={busy}
              />
            )}
            <div className={actionRow}>
              {challenge && (
                <ButtonPrimitive
                  size="large"
                  variant="neutral"
                  className="sm:mr-auto"
                  disabled={busy}
                  onClick={() => deletion()}
                >
                  Löschcode erneut senden
                </ButtonPrimitive>
              )}
              <ButtonPrimitive
                size="large"
                variant="neutral"
                disabled={busy}
                onClick={cancelDeletion}
              >
                Abbrechen
              </ButtonPrimitive>
              {challenge ? (
                <ButtonPrimitive
                  key="delete"
                  type="submit"
                  size="large"
                  variant="danger"
                  disabled={busy}
                >
                  Eintrag endgültig löschen
                </ButtonPrimitive>
              ) : (
                <ButtonPrimitive
                  key="request"
                  size="large"
                  variant="filled"
                  disabled={busy}
                  onClick={() => deletion()}
                >
                  Löschcode anfordern
                </ButtonPrimitive>
              )}
            </div>
          </form>
        </section>
      )}
      {(stage === "manage" || stage === "offer") && session && !session.editorial && (
        <Passkeys
          id={id}
          busy={busy}
          items={keys}
          run={passkeyTask}
          offer={stage === "offer"}
          close={closeKeys}
          update={(result, message) => {
            setKeys(result.keys);
            setNotice(message);
            if (stage === "offer") setStage("edit");
          }}
        />
      )}
      {stage === "edit" && session && (
        <>
          <div className="flex flex-col gap-3 min-[440px]:flex-row min-[440px]:flex-wrap">
            {!session.editorial && (
              <button
                type="button"
                disabled={busy}
                className={sessionAction}
                onClick={() => passkeyTask(() => showKeys(false))}
              >
                Zugang verwalten
              </button>
            )}
            {downloadButton}
            <a
              href={shopDetailPath(session.base.slug)}
              className={sessionAction}
              target="_blank"
              rel="noopener noreferrer"
            >
              Öffentlichen Eintrag ansehen
            </a>
            <button
              type="button"
              className={sessionAction + " min-[440px]:ml-auto"}
              disabled={busy}
              onClick={logout}
            >
              Abmelden
            </button>
          </div>
          {session.editorial ? (
            <NoticeCard inset title="Redaktionsmodus">
              Beim Speichern werden deine Änderungen sofort veröffentlicht. Die Kontaktadresse
              kannst du nur im Dashboard ändern.
            </NoticeCard>
          ) : (
            <NoticeCard inset>
              Beim Speichern werden deine Änderungen sofort veröffentlicht. Eine neue Kontaktadresse
              gilt erst, wenn du den Link in der Bestätigungsmail öffnest und die Änderung
              bestätigst.
            </NoticeCard>
          )}
          {!session.editorial && session.base.contactPending && (
            <div role="status">
              <NoticeCard inset title="Bestätigung ausstehend">
                Bitte bestätige die neue E-Mail-Adresse über den Link in deinem Postfach. Bis dahin
                gilt die bisherige Adresse.
              </NoticeCard>
            </div>
          )}
          {stale && (
            <button
              type="button"
              className={primary}
              disabled={busy}
              onClick={() => void run(load)}
            >
              Aktuellen Stand mit eigenen Eingaben laden
            </button>
          )}
          <form
            className="@container"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy && !stale && !needsPreview) void run(save);
            }}
          >
            <fieldset
              key={resetKey}
              ref={observeCards}
              disabled={busy}
              className="operator-cards grid grid-cols-1 items-start min-w-0"
            >
              <ShopFields
                editorial={session.editorial}
                value={session.draft}
                revision={session.base.revision}
                fallback={session.base.ogImage}
                preview={preview}
                previewLogo={previewLogo}
                categories={session.categories}
                update={update}
                upload={(file) =>
                  void run(async () => {
                    try {
                      update({ logo: await readLogo(file) });
                    } catch (reason) {
                      setError((reason as Error).message);
                    }
                  })
                }
              />
              <div className={actionRow + " col-span-full"}>
                <div
                  ref={entryActions}
                  role="group"
                  aria-label="Eintragsaktionen"
                  tabIndex={-1}
                  className="flex flex-wrap gap-2 sm:mr-auto rounded-control focus-visible:ring-2 focus-visible:ring-[var(--ds-focus-ring)]"
                >
                  {!session.editorial && (
                    <ButtonPrimitive
                      ref={deleteTrigger}
                      size="large"
                      variant="danger"
                      className="max-sm:grow max-sm:!px-2"
                      disabled={busy || stale}
                      onClick={() => {
                        setError("");
                        setNotice("");
                        setStage("delete");
                      }}
                    >
                      Eintrag löschen
                    </ButtonPrimitive>
                  )}
                  <ButtonPrimitive
                    size="large"
                    variant="neutral"
                    className="max-sm:grow max-sm:!px-2"
                    title="Alle ungespeicherten Änderungen verwerfen"
                    leadingIcon={
                      <ArrowCounterClockwiseIcon aria-hidden weight="duotone" className="size-4" />
                    }
                    disabled={
                      busy ||
                      (!dirty &&
                        !error &&
                        !preview &&
                        session.draft.socialMedia === session.base.socialMedia)
                    }
                    onClick={resetDraft}
                  >
                    Rückgängig
                  </ButtonPrimitive>
                </div>
                <ButtonPrimitive
                  size="large"
                  variant="filled"
                  disabled={stale || !dirty || needsPreview}
                  type="submit"
                >
                  Änderungen speichern
                </ButtonPrimitive>
              </div>
            </fieldset>
          </form>
        </>
      )}
    </div>
  );
}
