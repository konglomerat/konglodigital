import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { can } from "@/lib/access/access";
import {
  forbiddenResponse,
  getBuchhaltungRouteAccess,
  loadUserAccess,
} from "@/lib/access/server";
import { isCostCenterAllowed } from "@/lib/buchhaltung-werkbereiche";
import {
  addCampaiCostCenter,
  fetchCampaiCostCenters,
} from "@/lib/campai-cost-centers";
import { createSupabaseRouteClient } from "@/lib/supabase/route";

export const GET = async (request: NextRequest) => {
  // Rückerstattungen darf jedes Mitglied einreichen und dabei jede buchbare
  // Kostenstelle wählen — die Liste ist nicht vertraulich. Angemeldet reicht.
  if (request.nextUrl.searchParams.get("forReimbursement") === "1") {
    const { supabase } = createSupabaseRouteClient(request);
    const { data } = await supabase.auth.getUser();
    if (!data.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    try {
      return NextResponse.json({ costCenters: await fetchCampaiCostCenters() });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Failed to load Campai cost centers.";
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  const routeAccess = await getBuchhaltungRouteAccess(request, "receipts.view");
  if (!routeAccess.ok) {
    return routeAccess.response;
  }

  try {
    const includeNonBookable =
      request.nextUrl.searchParams.get("includeNonBookable") === "1";
    // Umbuchungen gehen auch an fremde Bereiche (z. B. Overhead an die Basis).
    const forTransfer = request.nextUrl.searchParams.get("forTransfer") === "1";
    // Sonst mit Bereichs-Buchhaltung nur die eigenen Kostenstellen — so bieten
    // die Buchungsformulare gar keine fremden an.
    const costCenters = (
      await fetchCampaiCostCenters({ includeNonBookable })
    ).filter(
      (option) =>
        forTransfer ||
        isCostCenterAllowed(option.value, routeAccess.allowedCostCenters),
    );

    return NextResponse.json({ costCenters });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to load Campai cost centers.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
};

export const POST = async (request: NextRequest) => {
  const { supabase } = createSupabaseRouteClient(request);
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (
    !can(await loadUserAccess(supabase, data.user), "receipts.edit")
  ) {
    return forbiddenResponse();
  }

  const body = (await request.json().catch(() => ({}))) as {
    number?: unknown;
    label?: unknown;
    bookable?: unknown;
  };

  const parsedNumber =
    typeof body.number === "number"
      ? body.number
      : typeof body.number === "string"
        ? Number.parseInt(body.number.trim(), 10)
        : Number.NaN;
  const label = typeof body.label === "string" ? body.label : "";

  if (!Number.isFinite(parsedNumber) || parsedNumber <= 0) {
    return NextResponse.json(
      { error: "Werkbereich-Nummer muss eine positive Zahl sein." },
      { status: 400 },
    );
  }

  if (!label.trim()) {
    return NextResponse.json(
      { error: "Werkbereich-Name ist erforderlich." },
      { status: 400 },
    );
  }

  try {
    const result = await addCampaiCostCenter({
      number: parsedNumber,
      label,
      bookable: body.bookable !== false,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to create Campai cost center.";
    const status = message.includes("existiert bereits") ? 409 : 500;
    return NextResponse.json({ error: message }, { status });
  }
};
