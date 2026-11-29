"use client";

import { useState } from "react";

import Button from "@/components/knglmrt/Button";
import { isPurchasable, type ShopProduct } from "@/lib/shop/types";

import { useShopCart } from "./ShopCart";

/**
 * Taste unter einer Produktkarte: direkt in den Warenkorb, wenn es nichts
 * auszuwählen gibt — sonst zur Detailseite (Variante wählen, Warteliste).
 */
export default function ProductCardCta({ product }: Readonly<{ product: ShopProduct }>) {
  const { add } = useShopCart();
  const [added, setAdded] = useState(false);
  const href = `/shop/${product.slug}`;

  if (!isPurchasable(product)) {
    return (
      <Button href={href} kind="secondary" size="small">
        Zur Warteliste
      </Button>
    );
  }
  if (product.variants.length > 0) {
    return (
      <Button href={href} kind="secondary" size="small">
        Motiv wählen
      </Button>
    );
  }
  return (
    <Button
      kind="primary"
      size="small"
      onClick={() => {
        add(product.id, "", 1);
        setAdded(true);
      }}
    >
      {added ? "Hinzugefügt" : "In den Warenkorb"}
    </Button>
  );
}
