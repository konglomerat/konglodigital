// Prüft das OpenID-Connect-Token, das Google dem Gmail-Add-on ausstellt
// (ScriptApp.getIdentityToken()). Darin steht die Mailadresse der Person, die
// geklickt hat — von Google signiert, also nicht vom Add-on frei wählbar.
// Ohne Abhängigkeit: RS256 mit node:crypto, Schlüssel von Google (JWKS).
import "server-only";

import { type JsonWebKey, createPublicKey, verify } from "node:crypto";

const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
/** Uhren dürfen so weit auseinandergehen. */
const LEEWAY_SECONDS = 60;

export type GoogleKey = JsonWebKey & { kid?: string };

export type GoogleIdentity = { email: string; audience: string };

export type IdentityResult =
  { ok: true; identity: GoogleIdentity } | { ok: false; reason: string; audience?: string };

const decodePart = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

// Googles Schlüssel wechseln selten; eine Stunde im Speicher reicht.
let cachedKeys: { keys: GoogleKey[]; until: number } | null = null;

export const fetchGoogleKeys = async (): Promise<GoogleKey[]> => {
  if (cachedKeys && cachedKeys.until > Date.now()) return cachedKeys.keys;
  const response = await fetch(GOOGLE_CERTS_URL, { cache: "no-store" });
  if (!response.ok) throw new Error(`Google-Schlüssel nicht abrufbar (${response.status}).`);
  const { keys } = (await response.json()) as { keys: GoogleKey[] };
  cachedKeys = { keys, until: Date.now() + 60 * 60 * 1000 };
  return keys;
};

/**
 * Signatur, Aussteller, Ablauf und Empfänger (Client-ID des Add-ons) prüfen.
 * Ist `audience` leer, schlägt die Prüfung fehl, nennt aber die Client-ID aus
 * dem (gültig signierten) Token — so lässt sich der Wert einmal ablesen.
 */
export const verifyGoogleIdToken = async (
  token: string,
  {
    audience,
    getKeys = fetchGoogleKeys,
    now = Date.now(),
  }: {
    audience: string | undefined;
    getKeys?: () => Promise<GoogleKey[]>;
    now?: number;
  },
): Promise<IdentityResult> => {
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, reason: "Kein gültiges Token." };
  let header: { alg?: string; kid?: string };
  let claims: Record<string, unknown>;
  try {
    header = decodePart(parts[0]);
    claims = decodePart(parts[1]);
  } catch {
    return { ok: false, reason: "Kein gültiges Token." };
  }
  if (header.alg !== "RS256") return { ok: false, reason: "Unerwartetes Signaturverfahren." };

  let keys = await getKeys();
  let key = keys.find((entry) => entry.kid === header.kid);
  if (!key && cachedKeys) {
    // Neuer Schlüssel bei Google: einmal frisch holen.
    cachedKeys = null;
    keys = await getKeys();
    key = keys.find((entry) => entry.kid === header.kid);
  }
  if (!key) return { ok: false, reason: "Unbekannter Schlüssel." };
  const signed = verify(
    "RSA-SHA256",
    Buffer.from(`${parts[0]}.${parts[1]}`),
    createPublicKey({ key, format: "jwk" }),
    Buffer.from(parts[2], "base64url"),
  );
  if (!signed) return { ok: false, reason: "Signatur ungültig." };

  const seconds = Math.floor(now / 1000);
  if (typeof claims.iss !== "string" || !GOOGLE_ISSUERS.has(claims.iss)) {
    return { ok: false, reason: "Token stammt nicht von Google." };
  }
  if (typeof claims.exp !== "number" || claims.exp + LEEWAY_SECONDS < seconds) {
    return { ok: false, reason: "Token abgelaufen." };
  }
  const tokenAudience = typeof claims.aud === "string" ? claims.aud : "";
  if (!audience) {
    return {
      ok: false,
      reason: "Client-ID des Add-ons ist nicht eingerichtet.",
      audience: tokenAudience,
    };
  }
  if (tokenAudience !== audience) {
    return {
      ok: false,
      reason: "Token gehört zu einem anderen Add-on.",
      audience: tokenAudience,
    };
  }
  if (typeof claims.email !== "string" || claims.email_verified !== true) {
    return { ok: false, reason: "Token enthält keine bestätigte Mailadresse." };
  }
  return {
    ok: true,
    identity: { email: claims.email, audience: tokenAudience },
  };
};
