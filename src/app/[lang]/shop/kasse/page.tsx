import type { Metadata } from "next";

import { isPaypalConfigured } from "@/lib/shop/paypal";

import CheckoutForm from "./CheckoutForm";

export const metadata: Metadata = {
  title: "Kasse",
};

export const dynamic = "force-dynamic";

export default async function ShopCheckoutPage({
  searchParams,
}: Readonly<{ searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  const params = await searchParams;
  const paypal = params.paypal === "abgelehnt" ? "abgelehnt" : params.paypal === "abgebrochen" ? "abgebrochen" : null;
  const token = typeof params.bestellung === "string" && /^[a-z0-9]{16,128}$/i.test(params.bestellung)
    ? params.bestellung
    : null;
  return (
    <div className="flex flex-col gap-6 pt-6 pb-10">
      <h1 className="m-0 font-display text-[length:var(--ui-size-title)] leading-[var(--ui-line-title)] font-black">
        Kasse
      </h1>
      <CheckoutForm
        paypalAvailable={isPaypalConfigured()}
        paypalReturn={paypal}
        abandonedOrderToken={paypal ? token : null}
      />
    </div>
  );
}
