import { createSign, generateKeyPairSync } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { type GoogleKey, verifyGoogleIdToken } from "./google-identity";

vi.mock("server-only", () => ({}));

const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);
const AUDIENCE = "1234-addon.apps.googleusercontent.com";

const makeKey = (kid: string) => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  return {
    privateKey,
    jwk: { ...publicKey.export({ format: "jwk" }), kid } as GoogleKey,
  };
};

const google = makeKey("google-1");
const other = makeKey("other");

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

const sign = (
  claims: Record<string, unknown>,
  {
    key = google,
    kid = "google-1",
    alg = "RS256",
  }: { key?: typeof google; kid?: string; alg?: string } = {},
) => {
  const data = `${b64({ alg, kid, typ: "JWT" })}.${b64(claims)}`;
  const signature = createSign("RSA-SHA256")
    .update(data)
    .sign(key.privateKey)
    .toString("base64url");
  return `${data}.${signature}`;
};

const valid = {
  iss: "https://accounts.google.com",
  aud: AUDIENCE,
  email: "max@verein.de",
  email_verified: true,
  exp: NOW / 1000 + 3600,
};

const check = (token: string, audience: string | undefined = AUDIENCE) =>
  verifyGoogleIdToken(token, {
    audience,
    now: NOW,
    getKeys: async () => [google.jwk],
  });

describe("verifyGoogleIdToken", () => {
  it("liest die Mailadresse aus einem gültigen Token", async () => {
    expect(await check(sign(valid))).toEqual({
      ok: true,
      identity: { email: "max@verein.de", audience: AUDIENCE },
    });
  });

  it("lehnt eine fremde Signatur ab", async () => {
    const result = await check(sign(valid, { key: other, kid: "google-1" }));
    expect(result).toMatchObject({ ok: false, reason: "Signatur ungültig." });
  });

  it("lehnt veränderte Angaben ab", async () => {
    const [header, , signature] = sign(valid).split(".");
    const forged = `${header}.${b64({ ...valid, email: "eva@verein.de" })}.${signature}`;
    expect(await check(forged)).toMatchObject({
      ok: false,
      reason: "Signatur ungültig.",
    });
  });

  it("lehnt unbekannte Schlüssel und andere Verfahren ab", async () => {
    expect(await check(sign(valid, { key: other, kid: "other" }))).toMatchObject({ ok: false });
    expect(await check(sign(valid, { alg: "HS256" }))).toMatchObject({
      ok: false,
    });
    expect(await check("kein.token")).toMatchObject({ ok: false });
  });

  it("lehnt abgelaufene Tokens ab", async () => {
    const result = await check(sign({ ...valid, exp: NOW / 1000 - 120 }));
    expect(result).toMatchObject({ ok: false, reason: "Token abgelaufen." });
  });

  it("lehnt andere Aussteller ab", async () => {
    const result = await check(sign({ ...valid, iss: "https://evil.example" }));
    expect(result).toMatchObject({ ok: false });
  });

  it("lehnt Tokens anderer Add-ons ab und nennt deren Client-ID", async () => {
    const result = await check(sign({ ...valid, aud: "fremd" }));
    expect(result).toMatchObject({ ok: false, audience: "fremd" });
  });

  it("nennt die Client-ID, solange sie nicht eingerichtet ist", async () => {
    const result = await check(sign(valid), "");
    expect(result).toMatchObject({ ok: false, audience: AUDIENCE });
  });

  it("verlangt eine bestätigte Mailadresse", async () => {
    const result = await check(sign({ ...valid, email_verified: false }));
    expect(result).toMatchObject({ ok: false });
  });
});
