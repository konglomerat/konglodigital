import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  isCampaiContactStatus,
  isCampaiContactType,
  streamCampaiContacts,
  type CampaiDirectoryContact,
} from "@/lib/campai-contact-directory";
import { can } from "@/lib/access/access";
import { loadUserAccess } from "@/lib/access/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseRouteClient } from "@/lib/supabase/route";

export const dynamic = "force-dynamic";

type ContactInviteStatus = "pending" | "invited" | "active";

type AuthSummary = {
  status: ContactInviteStatus;
  invitedAt: string | null;
  userId: string | null;
};

const buildAuthSummariesByEmail = async (): Promise<Map<string, AuthSummary>> => {
  const adminClient = createSupabaseAdminClient();
  const summaries = new Map<string, AuthSummary>();
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await adminClient.auth.admin.listUsers({
      page,
      perPage: 1000,
    });
    if (error) {
      throw error;
    }
    const users = data.users ?? [];
    for (const user of users) {
      const email = user.email?.trim().toLowerCase();
      if (!email) {
        continue;
      }
      const isActive = Boolean(
        user.email_confirmed_at || user.last_sign_in_at,
      );
      const invitedAtCandidate =
        (user as { invited_at?: string | null }).invited_at ??
        user.created_at ??
        null;
      summaries.set(email, {
        status: isActive ? "active" : "invited",
        invitedAt: invitedAtCandidate,
        userId: user.id,
      });
    }
    if (users.length < 1000) {
      break;
    }
  }
  return summaries;
};

const toRow = (
  contact: CampaiDirectoryContact,
  authSummariesByEmail: Map<string, AuthSummary>,
  showEndedTypes: boolean,
) => {
  // Ein Konto kann an der Haupt- oder einer Alternativadresse hängen —
  // ein aktives Konto zählt vor einer offenen Einladung.
  const addresses = [contact.email, ...contact.alternativeEmails].filter(
    (address, index, list): address is string =>
      Boolean(address) && list.indexOf(address) === index,
  );
  let authSummary: AuthSummary | undefined;
  let accountEmail: string | null = null;
  for (const address of addresses) {
    const summary = authSummariesByEmail.get(address);
    if (!summary) continue;
    if (
      !authSummary ||
      (summary.status === "active" && authSummary.status !== "active")
    ) {
      authSummary = summary;
      accountEmail = address;
    }
  }
  return {
    id: contact.id,
    name: contact.name,
    email: contact.email,
    alternativeEmails: contact.alternativeEmails.filter(
      (address) => address !== contact.email,
    ),
    accountEmail,
    memberNumber: contact.memberNumber,
    contactNumbers: contact.contactNumbers,
    balance: contact.balance,
    tags: contact.tags,
    // Aktive Liste: nur laufende Rollen; inaktive Liste: alle, sonst bliebe
    // die Spalte leer.
    types: showEndedTypes ? contact.types : contact.activeTypes,
    entryAt: contact.entryAt,
    inviteStatus: (authSummary?.status ?? "pending") as ContactInviteStatus,
    invitedAt: authSummary?.invitedAt ?? null,
    userId: authSummary?.userId ?? null,
  };
};

/**
 * Die Kontaktliste der Verwaltung, nach Typ (`?type=member`, ohne alle) und
 * Status (`?status=inactive`, Standard `active`) gefiltert. Die Antwort ist NDJSON: eine Zeile `{ contacts }` je
 * Campai-Seite, sobald sie da ist, zum Schluss `{ done: true }` — oder
 * `{ error }`, wenn unterwegs etwas schiefgeht. So füllt sich die Tabelle,
 * während Campai noch blättert.
 */
export const GET = async (request: NextRequest) => {
  const { supabase } = createSupabaseRouteClient(request);
  const { data } = await supabase.auth.getUser();

  if (!data.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!can(await loadUserAccess(supabase, data.user), "contacts.manage")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const typeParam = request.nextUrl.searchParams.get("type");
  if (typeParam && !isCampaiContactType(typeParam)) {
    return NextResponse.json(
      { error: `Unbekannter Kontakttyp „${typeParam}“.` },
      { status: 400 },
    );
  }
  const types = typeParam && isCampaiContactType(typeParam) ? [typeParam] : undefined;

  const statusParam = request.nextUrl.searchParams.get("status") ?? "active";
  if (!isCampaiContactStatus(statusParam)) {
    return NextResponse.json(
      { error: `Unbekannter Status „${statusParam}“.` },
      { status: 400 },
    );
  }

  // Läuft parallel zur ersten Campai-Seite an.
  const authSummariesPromise = buildAuthSummariesByEmail();
  authSummariesPromise.catch(() => undefined);

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: unknown) =>
        controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
      try {
        for await (const page of streamCampaiContacts(types, statusParam)) {
          if (request.signal.aborted) break;
          const authSummariesByEmail = await authSummariesPromise;
          send({
            contacts: page.map((contact) =>
              toRow(contact, authSummariesByEmail, statusParam === "inactive"),
            ),
          });
        }
        send({ done: true });
      } catch (error) {
        send({
          error:
            error instanceof Error
              ? error.message
              : "Campai-Kontakte konnten nicht geladen werden.",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
};
