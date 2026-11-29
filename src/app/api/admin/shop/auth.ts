import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { can } from "@/lib/access/access";
import { loadUserAccess } from "@/lib/access/server";
import { createSupabaseRouteClient } from "@/lib/supabase/route";

/** Shop-Verwaltung: wer shop.manage hat (Rolle Shop oder Admin). */
export const authorizeShop = async (
  request: NextRequest,
): Promise<{ actor: string } | { response: NextResponse }> => {
  const { supabase } = createSupabaseRouteClient(request);
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!can(await loadUserAccess(supabase, data.user), "shop.manage")) {
    return { response: NextResponse.json({ error: "Kein Zugriff" }, { status: 403 }) };
  }
  return { actor: data.user.email ?? "Verwaltung" };
};
