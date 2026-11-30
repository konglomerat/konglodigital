// Angebot anlegen — das Gegenstück zu receipts/invoice. Campais Angebote
// kennen weder Zahlungsart noch Lieferdatum; `dueDate` ist das Gültig-bis.
// (/api/campai/offer ist etwas anderes: der Entwurf aus dem 3D-Druck-Checkout.)
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { getBuchhaltungRouteAccess } from "@/lib/access/server";
import {
  addCampaiReceiptNotes,
  buildCampaiReceiptCreatorNote,
} from "@/lib/campai-receipt-notes";
import {
  loadCampaiConfig,
  type CampaiConfig,
} from "@/lib/campai-receipts/config";
import {
  prepareSalesDocument,
  type SalesDocumentBody,
} from "@/lib/campai-receipts/sales-document";
import { getMemberProfileByUserId } from "@/lib/member-profiles";
import { offerValidityNote } from "@/lib/sales-document";

export const POST = async (request: NextRequest) => {
  const routeAccess = await getBuchhaltungRouteAccess(request, "receipts.edit");
  if (!routeAccess.ok) {
    return routeAccess.response;
  }
  const { supabase, user } = routeAccess;

  let config: CampaiConfig;
  try {
    config = loadCampaiConfig();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }

  const body = (await request.json()) as SalesDocumentBody;
  const prepared = await prepareSalesDocument({
    body,
    config,
    allowedCostCenters: routeAccess.allowedCostCenters,
    defaultTitle: "Angebot",
  });
  if (!prepared.ok) {
    return prepared.response;
  }

  const response = await fetch(`${config.baseUrl}/receipts/offer`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": config.apiKey,
    },
    body: JSON.stringify({
      ...prepared.payload,
      note:
        prepared.payload.note.trim() ||
        offerValidityNote(prepared.payload.dueDate),
      offerStatus: "open",
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    return NextResponse.json(
      { error: errorBody || "Angebot konnte in Campai nicht angelegt werden." },
      { status: response.status },
    );
  }

  const created = (await response.json().catch(() => null)) as {
    _id?: string;
  } | null;
  const receiptId = created?._id ?? null;

  if (!receiptId) {
    return NextResponse.json({
      id: null,
      noteWarning:
        "Angebot erstellt, aber Campai hat keine Beleg-ID zurückgegeben. Die Campai-Notizen konnten nicht angelegt werden.",
    });
  }

  const memberProfile = await getMemberProfileByUserId(supabase, user.id);
  const noteResult = await addCampaiReceiptNotes({
    apiKey: config.apiKey,
    organizationId: config.organizationId,
    mandateId: config.mandateId,
    receiptId,
    contents: [
      buildCampaiReceiptCreatorNote({ user, memberProfile }),
      prepared.internalNote,
    ],
  });

  return NextResponse.json({
    id: receiptId,
    noteWarning: noteResult.ok
      ? undefined
      : `Angebot erstellt, aber die Campai-Notizen konnten nicht gespeichert werden: ${noteResult.error}`,
  });
};
