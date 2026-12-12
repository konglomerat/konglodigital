// Shop-Übersicht im Layout „raster“ aus dem Claude-Design „Shop.dc.html“:
// oben Anzahl und Filter, darunter das Produktraster. Der Filter steht in der
// URL (?filter=…). Die Kategorien aus dem CMS (Schwibbögen, Merch) zeigt die
// Seite gerade nicht, solange es so wenige Produkte gibt.
import type { Metadata } from "next";
import Link from "next/link";

import { cn } from "@/components/knglmrt/FieldShell";
import Notice from "@/components/knglmrt/Notice";
import { SHOP_FILTERS, type ShopFilterKey } from "@/lib/shop/config";
import { loadShopProducts } from "@/lib/shop/products";
import { isPurchasable } from "@/lib/shop/types";

import ProductCardCta from "./ProductCardCta";
import {
  productPriceText,
  productStatusBadge,
  shareImageMetadata,
  ShopInfo,
  ShopPicture,
} from "./ShopParts";
import Badge from "@/components/knglmrt/Badge";

const SHOP_DESCRIPTION =
  "Schwibbögen und Merch aus den Werkstätten des Konglomerat e.V. – online bestellen, in Dresden abholen.";

/**
 * Vorschau für geteilte Shop-Links: das Bild des ersten Produkts, das eins
 * hat (bestellbare zuerst, in der Reihenfolge des Shops).
 */
export const generateMetadata = async (): Promise<Metadata> => {
  const products = await loadShopProducts().catch(() => []);
  const image = [...products.filter(isPurchasable), ...products].find(
    (product) => product.shareImage,
  )?.shareImage;
  return {
    title: "Shop",
    description: SHOP_DESCRIPTION,
    alternates: { canonical: "/shop" },
    openGraph: {
      type: "website",
      url: "/shop",
      title: "Konglomerat Shop",
      description: SHOP_DESCRIPTION,
      siteName: "Konglomerat Shop",
      locale: "de_DE",
      ...(image ? { images: [shareImageMetadata(image)] } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: "Konglomerat Shop",
      description: SHOP_DESCRIPTION,
      ...(image ? { images: [image.url] } : {}),
    },
  };
};

const pick = <T extends string>(value: unknown, allowed: readonly { key: T }[], fallback: T): T =>
  typeof value === "string" && allowed.some((entry) => entry.key === value) ? (value as T) : fallback;

const buildHref = (filter: ShopFilterKey) =>
  filter === "alle" ? "/shop" : `/shop?filter=${filter}`;

export default async function ShopPage({
  searchParams,
}: Readonly<{ searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  const params = await searchParams;
  const filter = pick<ShopFilterKey>(params.filter, SHOP_FILTERS, "alle");

  const products = await loadShopProducts().catch(() => []);
  const visible = products.filter(
    (product) =>
      filter === "alle" || (filter === "verfuegbar" ? isPurchasable(product) : !isPurchasable(product)),
  );

  const emptyText =
    products.length === 0
      ? "Der Shop wird gerade eingeräumt. Schau bald wieder vorbei."
      : "Gerade nichts in dieser Auswahl.";

  return (
    <div className="flex flex-col gap-12">
      <header className="flex flex-col gap-4 pt-6">
        <h1 className="m-0 font-display text-[length:var(--ui-size-title)] leading-[var(--ui-line-title)] font-black text-foreground">
          Konglomerat Shop
        </h1>
        <p className="m-0">
          Keine Sorge, wir möchten nur dein Geld{" "}
          <em className="font-wide italic">…für den guten Zweck.</em>
        </p>
      </header>

      <section className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3 knglmrt-border-b pb-3">
          <span className="knglmrt-num">
            {visible.length} {visible.length === 1 ? "Produkt" : "Produkte"}
          </span>
          <nav aria-label="Filter" className="flex flex-wrap gap-1">
            {SHOP_FILTERS.map((entry) => {
              const active = entry.key === filter;
              return (
                <Link
                  key={entry.key}
                  href={buildHref(entry.key)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "px-3 py-1.5 no-underline transition",
                    active
                      ? "bg-foreground font-bold text-background"
                      : "text-foreground hover:bg-primary-soft",
                  )}
                >
                  {entry.label}
                </Link>
              );
            })}
          </nav>
        </div>

        {visible.length === 0 ? (
          <Notice tone="grau" faceNumber={14}>
            {emptyText}
          </Notice>
        ) : (
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-x-6 gap-y-10 p-0">
            {visible.map((product) => {
              const status = productStatusBadge(product);
              const href = `/shop/${product.slug}`;
              return (
                <li key={product.id} className="flex min-w-0 flex-col gap-2.5">
                  <Link href={href} className="relative block" aria-label={product.title}>
                    <ShopPicture
                      image={product.images[0]}
                      placeholder={`Foto ${product.title}`}
                      className="aspect-square"
                    />
                    <span className="pointer-events-none absolute top-2.5 left-2.5">
                      <Badge tone={status.tone}>{status.label}</Badge>
                    </span>
                  </Link>
                  <Link href={href} className="flex flex-col gap-0.5 text-foreground no-underline">
                    <span className="font-bold">{product.title}</span>
                    {product.subtitle ? <span>{product.subtitle}</span> : null}
                    <span className="knglmrt-num mt-1.5 font-bold">{productPriceText(product)}</span>
                  </Link>
                  <div className="flex">
                    <ProductCardCta product={product} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ShopInfo />
    </div>
  );
}
