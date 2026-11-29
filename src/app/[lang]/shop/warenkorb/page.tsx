import type { Metadata } from "next";

import CartView from "./CartView";

export const metadata: Metadata = {
  title: "Warenkorb",
};

export default function ShopCartPage() {
  return (
    <div className="flex flex-col gap-6 pt-6 pb-10">
      <h1 className="m-0 font-display text-[length:var(--ui-size-title)] leading-[var(--ui-line-title)] font-black">
        Warenkorb
      </h1>
      <CartView />
    </div>
  );
}
