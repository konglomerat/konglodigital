import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { getBuchhaltungRouteAccess } from "@/lib/access/server";
import { isCostCenterAllowed } from "@/lib/buchhaltung-werkbereiche";
import { fetchCampaiCostCenters } from "@/lib/campai-cost-centers";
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
