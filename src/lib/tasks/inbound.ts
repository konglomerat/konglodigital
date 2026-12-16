// Schnittstelle für das Gmail-Add-on (apps/gmail-addon). Das Add-on schickt
// ein gemeinsames Geheimnis (TASKS_INBOUND_SECRET) und die Mailadresse der
// Person, die geklickt hat. Das Geheimnis allein reicht nicht: Rechte hat nur,
// wer die Liste auch in der Weboberfläche sehen darf.
import "server-only";

import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import type { UserAccess } from "@/lib/access/access";
import { loadAccessOf } from "@/lib/access/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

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

/** Geheimnis prüfen und die klickende Person über ihre Mailadresse finden. */
export const authorizeInbound = async (
  request: NextRequest,
  actorEmail: unknown,
): Promise<InboundActor | { response: NextResponse }> => {
  if (!validInboundSecret(request.headers.get("authorization"), process.env.TASKS_INBOUND_SECRET)) {
    return { response: inboundError("Unauthorized", 401) };
  }
  if (typeof actorEmail !== "string" || !actorEmail.includes("@")) {
    return { response: inboundError("actorEmail fehlt.", 400) };
  }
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
