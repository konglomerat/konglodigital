// Shop-Produkte aus dem Payload-CMS (Collection shop-products). Die
// öffentliche Seite liest mit 60 s Cache; Bestellungen und Warteliste laden
// mit `fresh`, damit Preis und Status zum Zeitpunkt der Bestellung gelten.
import "server-only";

import { cache } from "react";

import {
  fetchPayloadJson,
  getPayloadCmsBaseUrl,
  resolvePayloadMediaUrl,
  type PayloadMedia,
} from "@/lib/payload-cms";

import { SHOP_FIXTURE_PRODUCTS } from "./fixtures";
import { loadReservedQuantities } from "./store";
import {
  DEFAULT_COST_CENTER2,
  type ShopCategory,
  type ShopImage,
  type ShopProduct,
  type ShopProductStatus,
} from "./types";

type RawShopProduct = {
  id: number | string;
  title?: string | null;
  slug?: string | null;
  subtitle?: string | null;
  teaser?: string | null;
  category?: string | null;
  status?: string | null;
  price?: number | null;
  stock?: number | null;
  maxPerOrder?: number | null;
  costCenter?: string | null;
  images?: Array<PayloadMedia | number | string> | null;
  variants?: Array<{ label?: string | null; image?: PayloadMedia | number | null }> | null;
  description?: string | null;
  specs?: Array<{ label?: string | null; value?: string | null }> | null;
  faq?: Array<{ question?: string | null; answer?: string | null }> | null;
  buildIntro?: string | null;
  buildSteps?: Array<{
    title?: string | null;
    text?: string | null;
    image?: PayloadMedia | number | null;
  }> | null;
  buildPdf?: PayloadMedia | number | null;
  safetyNote?: string | null;
  published?: boolean | null;
};

const CATEGORIES: ShopCategory[] = ["schwibboegen", "merch"];
const STATUSES: ShopProductStatus[] = ["available", "soon", "soldout"];

const toImage = (
  value: PayloadMedia | number | string | null | undefined,
  fallbackAlt: string,
): ShopImage | null => {
  if (!value || typeof value !== "object") return null;
  const url = resolvePayloadMediaUrl(value.url ?? null);
  if (!url) return null;
  return {
    url,
    alt: value.alt?.trim() || fallbackAlt,
    width: value.width ?? null,
    height: value.height ?? null,
  };
};

type MediaSize = { url?: string | null; width?: number | null; height?: number | null };

/**
 * Der „og“-Zuschnitt (1200×630, siehe apps/cms Media) eines Bilds. Messenger
 * zeigen große Originale oft gar nicht an; der Zuschnitt ist klein genug und
 * hat das Seitenverhältnis, das sie erwarten.
 */
const toShareImage = (
  value: PayloadMedia | number | string | null | undefined,
  fallbackAlt: string,
): ShopImage | null => {
  const image = toImage(value, fallbackAlt);
  if (!image || !value || typeof value !== "object") return image;
  const og = (value.sizes as Record<string, MediaSize | undefined> | undefined)?.og;
  const url = resolvePayloadMediaUrl(og?.url ?? null);
  return url
    ? { url, alt: image.alt, width: og?.width ?? 1200, height: og?.height ?? 630 }
    : image;
};

const paragraphs = (value: string | null | undefined) =>
  (value ?? "")
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);

const normalize = (raw: RawShopProduct): ShopProduct | null => {
  const title = raw.title?.trim();
  const slug = raw.slug?.trim();
  if (!title || !slug) return null;

  const category = CATEGORIES.includes(raw.category as ShopCategory)
    ? (raw.category as ShopCategory)
    : "schwibboegen";
  const status = STATUSES.includes(raw.status as ShopProductStatus)
    ? (raw.status as ShopProductStatus)
    : "soon";
  const priceCents =
    typeof raw.price === "number" && raw.price > 0
      ? Math.round(raw.price * 100)
      : null;
  const stock =
    typeof raw.stock === "number" && raw.stock >= 0 ? Math.floor(raw.stock) : null;

  return {
    id: String(raw.id),
    slug,
    title,
    subtitle: raw.subtitle?.trim() ?? "",
    teaser: raw.teaser?.trim() ?? "",
    category,
    status,
    priceCents,
    stock,
    remaining: stock,
    maxPerOrder: Math.max(1, Math.floor(raw.maxPerOrder ?? 10)),
    costCenter2: Number.parseInt(raw.costCenter ?? "", 10) || DEFAULT_COST_CENTER2[category],
    images: (raw.images ?? [])
      .map((image) => toImage(image, title))
      .filter((image): image is ShopImage => Boolean(image)),
    shareImage:
      (raw.images ?? [])
        .map((image) => toShareImage(image, title))
        .find((image): image is ShopImage => Boolean(image)) ?? null,
    variants: (raw.variants ?? [])
      .map((variant) => ({
        label: variant.label?.trim() ?? "",
        image: toImage(variant.image, `${title} – ${variant.label ?? ""}`),
      }))
      .filter((variant) => variant.label),
    description: paragraphs(raw.description),
    specs: (raw.specs ?? [])
      .map((spec) => ({
        label: spec.label?.trim() ?? "",
        value: spec.value?.trim() ?? "",
      }))
      .filter((spec) => spec.label && spec.value),
    faq: (raw.faq ?? [])
      .map((entry) => ({
        question: entry.question?.trim() ?? "",
        answer: entry.answer?.trim() ?? "",
      }))
      .filter((entry) => entry.question && entry.answer),
    buildIntro: raw.buildIntro?.trim() ?? "",
    buildSteps: (raw.buildSteps ?? [])
      .map((step, index) => ({
        title: step.title?.trim() ?? "",
        text: step.text?.trim() ?? "",
        image: toImage(step.image, `Schritt ${index + 1}`),
      }))
      .filter((step) => step.title),
    buildPdfUrl:
      raw.buildPdf && typeof raw.buildPdf === "object"
        ? resolvePayloadMediaUrl(raw.buildPdf.url ?? null)
        : null,
    safetyNote: raw.safetyNote?.trim() ?? "",
  };
};

/**
 * Lokal zeigt die App auf das Produktiv-CMS. Solange die Collection dort noch
 * nicht existiert, lassen sich Seiten und Abläufe mit SHOP_USE_FIXTURES=true
 * an Beispielprodukten testen. In Produktion greift das nie.
 */
const fixturesEnabled = () =>
  process.env.NODE_ENV !== "production" &&
  process.env.SHOP_USE_FIXTURES?.trim().toLowerCase() === "true";

const fetchRawProducts = async (fresh: boolean): Promise<RawShopProduct[]> => {
  if (fixturesEnabled()) return SHOP_FIXTURE_PRODUCTS;

  const baseUrl = getPayloadCmsBaseUrl();
  if (!baseUrl) return [];
  const url = new URL("/api/shop-products", baseUrl);
  url.searchParams.set("where[published][equals]", "true");
  url.searchParams.set("depth", "1");
  url.searchParams.set("sort", "sortOrder");
  url.searchParams.set("limit", "100");

  if (fresh) {
    try {
      const response = await fetch(url, {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        throw new Error(`CMS antwortet mit HTTP ${response.status}.`);
      }
      const payload = (await response.json()) as { docs?: RawShopProduct[] };
      return payload.docs ?? [];
    } catch (error) {
      // Ohne frische Produktdaten darf keine Bestellung durchgehen.
      throw new Error("Die Produkte konnten gerade nicht geladen werden.", {
        cause: error,
      });
    }
  }

  const payload = await fetchPayloadJson<{ docs?: RawShopProduct[] }>(url);
  return payload?.docs ?? [];
};

const withRemaining = async (products: ShopProduct[], fresh: boolean) => {
  if (!products.some((product) => product.stock !== null)) return products;
  let reserved: Map<string, number>;
  try {
    reserved = await loadReservedQuantities();
  } catch (error) {
    // Bestellungen prüfen den Bestand streng; die Schaufenster-Seiten zeigen
    // lieber den CMS-Bestand als gar nichts.
    if (fresh) throw error;
    console.error("[shop] Bestand nicht ladbar", error);
    return products;
  }
  return products.map((product) =>
    product.stock === null
      ? product
      : {
          ...product,
          remaining: Math.max(0, product.stock - (reserved.get(product.id) ?? 0)),
        },
  );
};

const loadProducts = async (fresh: boolean) => {
  const raw = await fetchRawProducts(fresh);
  const products = raw
    .filter((item) => item.published !== false)
    .map(normalize)
    .filter((item): item is ShopProduct => Boolean(item));
  return withRemaining(products, fresh);
};

/** Für die öffentlichen Seiten, je Request einmal. */
export const loadShopProducts = cache(() => loadProducts(false));

export const loadShopProduct = async (slug: string) =>
  (await loadShopProducts()).find((product) => product.slug === slug) ?? null;

/** Ohne Cache, für Bestellung und Warteliste. Wirft, wenn das CMS fehlt. */
export const loadShopProductsFresh = () => loadProducts(true);
