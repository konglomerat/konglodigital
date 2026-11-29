"use client";

import Link from "next/link";

import Button from "@/components/knglmrt/Button";
import Notice from "@/components/knglmrt/Notice";
import Stepper from "@/components/knglmrt/Stepper";
import { formatEuro } from "@/lib/shop/format";

import { useShopCart } from "../ShopCart";
import { ShopPicture } from "../ShopParts";

export default function CartView() {
  const { ready, rows, totalCents, setQty, remove } = useShopCart();

  if (!ready) {
    return <div className="h-40 animate-pulse bg-muted" aria-busy />;
  }

  if (rows.length === 0) {
    return (
      <div className="flex max-w-[520px] flex-col items-start gap-4">
        <Notice tone="grau" faceNumber={4}>
          Dein Warenkorb ist leer. Die Sachen stehen noch im Regal.
        </Notice>
        <Button href="/shop" kind="primary">
          Zum Shop
        </Button>
      </div>
    );
  }

  const hasUnavailable = rows.some((row) => row.unavailable);

  return (
    <div className="flex flex-wrap items-start gap-12">
      <div className="min-w-0 flex-[999_1_560px] knglmrt-border">
        <div className="knglmrt-label hidden grid-cols-[96px_minmax(0,1fr)_140px_110px] gap-4 knglmrt-border-b px-4 py-2.5 md:grid">
          <span>Artikel</span>
          <span />
          <span>Anzahl</span>
          <span className="text-right">Summe</span>
        </div>
        <ul className="m-0 list-none p-0">
          {rows.map((row) => (
            <li
              key={row.key}
              className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-4 border-b border-[var(--knglmrt-dark-30)] px-4 py-3.5 md:grid-cols-[96px_minmax(0,1fr)_140px_110px]"
            >
              <Link href={`/shop/${row.product.slug}`} aria-label={row.product.title}>
                <ShopPicture
                  image={row.product.images[0]}
                  placeholder=""
                  className="aspect-[4/3]"
                />
              </Link>
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="font-bold">{row.product.title}</span>
                {row.variant ? <span>{row.variant}</span> : null}
                <span className="knglmrt-num text-muted-foreground">
                  {formatEuro(row.unitCents)} / Stück
                </span>
                {row.unavailable ? (
                  <span className="text-primary">Gerade nicht erhältlich – bitte entfernen.</span>
                ) : null}
                <div className="mt-1.5 flex">
                  <Button kind="quiet" size="chip" onClick={() => remove(row.key)}>
                    Entfernen
                  </Button>
                </div>
              </div>
              <Stepper
                label="Anzahl"
                value={row.qty}
                min={1}
                max={Math.max(
                  row.qty,
                  Math.min(row.product.maxPerOrder, row.product.remaining ?? row.product.maxPerOrder),
                )}
                onChange={(qty) => setQty(row.key, qty)}
                className="col-span-2 md:col-span-1 [&_label]:md:sr-only"
              />
              <span className="knglmrt-num col-span-2 text-right md:col-span-1">
                {formatEuro(row.totalCents)}
              </span>
            </li>
          ))}
        </ul>
        <div className="px-4 py-3.5">
          <Button href="/shop" kind="tertiary">
            Weiter einkaufen
          </Button>
        </div>
      </div>

      <aside className="flex min-w-0 flex-[1_1_280px] flex-col gap-3 bg-muted px-6 py-5">
        <span className="knglmrt-label">Übersicht</span>
        <div className="flex justify-between gap-3">
          <span>Zwischensumme</span>
          <span className="knglmrt-num">{formatEuro(totalCents)}</span>
        </div>
        <div className="flex justify-between gap-3">
          <span>Versand</span>
          <span>entfällt, nur Abholung</span>
        </div>
        <div className="flex items-baseline justify-between gap-3 knglmrt-border-t pt-3">
          <span className="font-bold">Gesamt</span>
          <span className="knglmrt-value">{formatEuro(totalCents)}</span>
        </div>
        {hasUnavailable ? (
          <span className="text-primary">
            Nicht erhältliche Artikel zählen nicht mit und werden nicht bestellt.
          </span>
        ) : null}
        {totalCents > 0 ? (
          <Button href="/shop/kasse" kind="emphasis" fullWidth className="mt-2">
            Zur Kasse
          </Button>
        ) : null}
      </aside>
    </div>
  );
}
