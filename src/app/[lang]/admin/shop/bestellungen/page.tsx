import type { Metadata } from "next";

import { reconcileVorkasseOrders } from "@/lib/shop/orders";
import { listOrders } from "@/lib/shop/store";

import SubPageTitle from "../../SubPageTitle";
import OrdersClient from "./OrdersClient";

export const metadata: Metadata = {
  title: "Shop-Bestellungen",
};

export const dynamic = "force-dynamic";

export default async function ShopOrdersPage() {
  // Falls ein Campai-Webhook fehlte: offene Vorkasse beim Öffnen abgleichen.
  await reconcileVorkasseOrders().catch((error) =>
    console.error("[shop] Vorkasse-Abgleich beim Öffnen fehlgeschlagen", error),
  );
  const orders = await listOrders().catch(() => null);

  return (
    <div className="flex flex-col gap-6">
      <SubPageTitle
        ressort="shop"
        title="Bestellungen"
        subTitle="Bezahlte Bestellungen packen, Abholung ankündigen, abgeholt markieren. Vorkasse wird beim Öffnen mit Campai abgeglichen; nach Ablauf der Zahlungsfrist erinnert der Shop selbst und storniert nach einer Nachfrist."
      />
      {orders ? (
        <OrdersClient initialOrders={orders} />
      ) : (
        <p className="m-0 text-primary">
          Die Bestellungen ließen sich nicht laden. Ist die Supabase-Migration „shop“ angewendet?
        </p>
      )}
    </div>
  );
}
