import type { Metadata } from "next";

import { listCoupons } from "@/lib/shop/store";

import SubPageTitle from "../../SubPageTitle";
import CouponsClient from "./CouponsClient";

export const metadata: Metadata = {
  title: "Shop-Gutscheine",
};

export const dynamic = "force-dynamic";

export default async function ShopCouponsPage() {
  const coupons = await listCoupons().catch((error) => {
    console.error("[shop] Gutscheine nicht ladbar", error);
    return null;
  });

  return (
    <div className="flex flex-col gap-6">
      <SubPageTitle
        ressort="shop"
        title="Gutscheine"
        subTitle="Codes für Rabatte an der Kasse. Pro Bestellung gilt ein Code."
      />
      {coupons ? (
        <CouponsClient initialCoupons={coupons} />
      ) : (
        <p className="m-0 text-primary">
          Die Gutscheine ließen sich nicht laden. Ist die Supabase-Migration „shop_coupons“ angewendet?
        </p>
      )}
    </div>
  );
}
