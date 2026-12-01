import type { Metadata } from "next";

import { loadShopProducts } from "@/lib/shop/products";
import { listWaitlist } from "@/lib/shop/store";
import { isPurchasable } from "@/lib/shop/types";

import SubPageTitle from "../../SubPageTitle";
import WaitlistClient, { type WaitlistGroup } from "./WaitlistClient";

export const metadata: Metadata = {
  title: "Shop-Warteliste",
};

export const dynamic = "force-dynamic";

export default async function ShopWaitlistPage() {
  const [entries, products] = await Promise.all([
    listWaitlist().catch(() => null),
    loadShopProducts().catch(() => []),
  ]);

  const groups: WaitlistGroup[] = [];
  for (const entry of entries ?? []) {
    let group = groups.find((item) => item.productId === entry.productId);
    if (!group) {
      const product = products.find((item) => item.id === entry.productId);
      group = {
        productId: entry.productId,
        title: product?.title ?? entry.productTitle,
        slug: product?.slug ?? entry.productSlug,
        purchasable: product ? isPurchasable(product) : false,
        missing: !product,
        pending: 0,
        notified: 0,
        variants: {},
        entries: [],
      };
      groups.push(group);
    }
    if (entry.notifiedAt) group.notified += 1;
    else {
      group.pending += 1;
      for (const variant of entry.variants) {
        group.variants[variant] = (group.variants[variant] ?? 0) + 1;
      }
    }
    group.entries.push({
      id: entry.id,
      email: entry.email,
      variants: entry.variants,
      createdAt: entry.createdAt,
      notifiedAt: entry.notifiedAt,
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <SubPageTitle
        ressort="shop"
        title="Warteliste"
        subTitle="Wer auf welches Produkt wartet. Sobald ein Produkt bestellbar ist, bekommt jede Person automatisch eine Mail: nach dem Speichern im CMS meist sofort, sonst spätestens bei der stündlichen Prüfung."
      />
      {entries ? (
        <WaitlistClient groups={groups} />
      ) : (
        <p className="m-0 text-primary">
          Die Warteliste ließ sich nicht laden. Ist die Supabase-Migration „shop“ angewendet?
        </p>
      )}
    </div>
  );
}
