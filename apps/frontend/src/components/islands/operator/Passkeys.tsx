import {
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { useState } from "react";

import { ButtonPrimitive } from "@lmaa/ui";

import { NoticeCard } from "@/components/NoticeCard";

import { operator } from "./editor";
import { Field } from "./ShopFields";

export type KeyList = { keys: { id: number; label: string; createdAt: string }[] };

export function supported() {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof window.PublicKeyCredential === "function" &&
    !!navigator.credentials
  );
}
export async function signIn(id: number) {
  const { options } = await operator<{ options: PublicKeyCredentialRequestOptionsJSON }>(
    id,
    "passkeys",
    { action: "login" },
  );
  const credential = await startAuthentication({ optionsJSON: options });
  await operator(id, "passkeys", { action: "authenticate", credential });
}
export function Passkeys({
  id,
  items,
  offer,
  busy,
  run,
  close,
  update,
}: {
  id: number;
  items: KeyList["keys"];
  offer: boolean;
  busy: boolean;
  run: (task: () => Promise<void>) => void;
  close: () => void;
  update: (list: KeyList, message: string) => void;
}) {
  const [label, setLabel] = useState("");
  const [remove, setRemove] = useState<number | null>(null);
  const duplicate = items.some((k) => k.label === label.trim());
  async function add() {
    const { options } = await operator<{ options: PublicKeyCredentialCreationOptionsJSON }>(
      id,
      "passkeys",
      { action: "register" },
    );
    const credential = await startRegistration({ optionsJSON: options });
    const result = await operator<KeyList>(id, "passkeys", {
      action: "add",
      credential,
      label: label.trim(),
    });
    setLabel("");
    update(result, "Dein Passkey ist eingerichtet.");
  }
  return (
    <section className="grid gap-5" aria-labelledby="access-heading">
      <h2 className="font-serif font-semibold text-xl" id="access-heading">
        {offer ? "Beim nächsten Mal einfacher anmelden" : "Zugang verwalten"}
      </h2>
      <NoticeCard inset>
        {offer
          ? "Mit einem Passkey kannst du dich künftig ohne E-Mail-Code anmelden. Bestätige die Anmeldung zum Beispiel mit deinem Fingerabdruck, deinem Gesicht oder deiner Geräte-PIN."
          : "Jeder Passkey erlaubt den Zugriff auf diesen Shop. Du kannst dich weiterhin per E-Mail-Code anmelden."}
      </NoticeCard>
      {items.length > 0 && (
        <ul className="grid gap-3">
          {items.map((k) => (
            <li key={k.id} className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <strong>{k.label}</strong>
                <p className="text-sm">
                  Erstellt am {new Date(k.createdAt).toLocaleDateString("de-DE")}
                </p>
              </div>
              {remove === k.id ? (
                <div className="flex flex-wrap gap-2">
                  <ButtonPrimitive
                    variant="neutral"
                    disabled={busy}
                    onClick={() => setRemove(null)}
                  >
                    Abbrechen
                  </ButtonPrimitive>
                  <ButtonPrimitive
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const result = await operator<KeyList>(id, "passkeys", {
                          action: "remove",
                          keyId: k.id,
                        });
                        setRemove(null);
                        update(result, "Passkey entfernt.");
                      })
                    }
                  >
                    Entfernen bestätigen
                  </ButtonPrimitive>
                </div>
              ) : (
                <ButtonPrimitive variant="neutral" disabled={busy} onClick={() => setRemove(k.id)}>
                  Entfernen
                </ButtonPrimitive>
              )}
            </li>
          ))}
        </ul>
      )}
      {supported() && items.length < 20 ? (
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && !duplicate && label.trim()) run(add);
          }}
        >
          <Field
            label="Name des Passkeys"
            placeholder="z. B. Laptop im Büro"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={60}
            disabled={busy}
            required
          />
          {duplicate && <p role="alert">Bitte wähle einen anderen Namen.</p>}
          <div className="flex flex-wrap gap-3">
            <ButtonPrimitive
              type="submit"
              variant="filled"
              size="large"
              disabled={busy || !label.trim() || duplicate}
            >
              {offer ? "Passkey einrichten" : "Passkey hinzufügen"}
            </ButtonPrimitive>
            <ButtonPrimitive variant="neutral" size="large" disabled={busy} onClick={close}>
              {offer ? "Vielleicht später" : "Zurück zum Editor"}
            </ButtonPrimitive>
          </div>
        </form>
      ) : (
        <>
          <p>
            {items.length >= 20
              ? "Für diesen Shop sind bereits 20 Passkeys eingerichtet."
              : "Dieser Browser unterstützt keine Passkeys. Du kannst weiterhin den E-Mail-Code verwenden."}
          </p>
          <ButtonPrimitive variant="neutral" disabled={busy} onClick={close}>
            Zurück zum Editor
          </ButtonPrimitive>
        </>
      )}
    </section>
  );
}
