// Schnittstelle für das Gmail-Add-on (apps/gmail-addon). Das Add-on schickt
// ein gemeinsames Geheimnis (TASKS_INBOUND_SECRET) und ein von Google
// signiertes Identitäts-Token der Person, die geklickt hat (Header
// X-Konglo-Id-Token). Die Mailadresse kommt nur aus dem Token — wer das
// Geheimnis kennt, kann sich trotzdem nicht als jemand anderes ausgeben.
// Rechte hat nur, wer die Liste auch in der Weboberfläche sehen darf.
import "server-only";

import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import type { UserAccess } from "@/lib/access/access";
import { loadAccessOf } from "@/lib/access/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import { verifyGoogleIdToken } from "./google-identity";
import { findPersonByEmail, listTaskPeople } from "./people";
import type { TaskPerson } from "./types";

export const validInboundSecret = (header: string | null, secret: string | undefined) => {
  if (!secret || secret.length < 32 || !header?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
};

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const inboundError = (error: string, status: number) => json({ error }, status);

export const inboundJson = (body: unknown) => json(body);

export type InboundActor = {
  person: TaskPerson;
  access: UserAccess | null;
  people: TaskPerson[];
};

export const IDENTITY_HEADER = "x-konglo-id-token";
// Erster Name des Headers. Header mit X-Google-… kommen vermutlich nicht an
// (Googles UrlFetch entfernt sie); bleibt nur, falls ein Add-on ihn noch schickt.
const LEGACY_IDENTITY_HEADER = "x-google-id-token";

/** Geheimnis und Google-Token prüfen, dann die klickende Person finden. */
export const authorizeInbound = async (
  request: NextRequest,
): Promise<InboundActor | { response: NextResponse }> => {
  if (!validInboundSecret(request.headers.get("authorization"), process.env.TASKS_INBOUND_SECRET)) {
    return { response: inboundError("Unauthorized", 401) };
  }
  const token =
    request.headers.get(IDENTITY_HEADER) ?? request.headers.get(LEGACY_IDENTITY_HEADER);
  if (!token) {
    return { response: inboundError("Identitäts-Token fehlt. Bitte das Add-on aktualisieren.", 401) };
  }
  let result: Awaited<ReturnType<typeof verifyGoogleIdToken>>;
  try {
    result = await verifyGoogleIdToken(token, {
      audience: process.env.TASKS_INBOUND_GOOGLE_CLIENT_ID,
    });
  } catch (error) {
    // Googles Schlüssel nicht erreichbar o. Ä.: kein Fehler des Add-ons.
    console.error("[tasks/inbound] Token-Prüfung fehlgeschlagen", error);
    return { response: inboundError("Anmeldung bei Google konnte nicht geprüft werden.", 502) };
  }
  if (!result.ok) {
    // Die Client-ID ist nicht geheim; einmal anzeigen, damit man sie eintragen kann.
    const hint = result.audience
      ? ` TASKS_INBOUND_GOOGLE_CLIENT_ID für dieses Add-on: ${result.audience}`
      : "";
    return { response: inboundError(`${result.reason}${hint}`, 401) };
  }
  const actorEmail = result.identity.email;
  const people = await listTaskPeople();
  const person = findPersonByEmail(people, actorEmail);
  if (!person) {
    // Auch wer ein Konto hat, aber keinen Verwaltungszugang, landet hier.
    return {
      response: inboundError(
        `${actorEmail} hat in konglodigital kein Konto mit Verwaltungszugang. ` +
          "Die Gmail-Adresse muss die Anmelde-Adresse sein.",
        403,
      ),
    };
  }
  const access = await loadAccessOf(createSupabaseAdminClient(), person);
  return { person, access, people };
};

/** Link in die Verwaltung auf den passenden Reiter. */
export const tasksPageUrl = (request: NextRequest, board: string) => {
  const base =
    process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;
  return `${base.replace(/\/+$/, "")}/admin/aufgaben?board=${encodeURIComponent(board)}`;
};

/** Message-ID ohne spitze Klammern und Leerraum. */
export const normalizeMessageId = (value: unknown) =>
  typeof value === "string" ? value.trim().replace(/^<|>$/g, "").trim() || null : null;
