// Gemeinsamer Rahmen aller Shop-Seiten: Warenkorb (Client-Kontext mit den
// Produkten vom Server) und die Schrittleiste.
import type { Metadata } from "next";
import type { ReactNode } from "react";

import { loadShopProducts } from "@/lib/shop/products";

import ShopBar from "./ShopBar";
import { ShopCartProvider } from "./ShopCart";

export const metadata: Metadata = {
  title: {
    template: "%s · Konglomerat Shop",
    default: "Shop",
  },
};

export default async function ShopLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  const products = await loadShopProducts().catch(() => []);
  return (
    <ShopCartProvider products={products}>
      <ShopBar />
      <div className="mx-auto w-full max-w-[1180px]">{children}</div>
    </ShopCartProvider>
  );
}
