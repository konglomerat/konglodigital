// Produktdetail: Bild und Kaufbereich, Galerie, Beschreibung mit technischen
// Daten, Bauanleitung und häufige Fragen — nach „Shop.dc.html“.
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import Button from "@/components/knglmrt/Button";
import Notice from "@/components/knglmrt/Notice";
import { SHOP_DEFAULT_FAQ } from "@/lib/shop/config";
import { loadShopProduct } from "@/lib/shop/products";

import { ProductBadges, productPriceText, shareImageMetadata, ShopInfo } from "../ShopParts";
import ProductBuyBox from "./ProductBuyBox";
import { type ShopLightboxImage, ShopLightbox, ZoomableShopPicture } from "./ShopLightbox";

type Params = Promise<{ slug: string }>;

// Beschreibung und Antworten sind Klartext aus dem CMS; Web-Adressen darin
// werden zu Links.
function LinkedText({ text }: { text: string }) {
  return text.split(/(https?:\/\/[^\s]+[^\s.,;:!?)»“"])/g).map((part, index) =>
    index % 2 === 1 ? (
      <a key={index} href={part} target="_blank" rel="noreferrer" className="break-all text-primary underline">
        {part}
      </a>
    ) : (
      part
    ),
  );
}

export const generateMetadata = async ({ params }: { params: Params }): Promise<Metadata> => {
  const product = await loadShopProduct((await params).slug).catch(() => null);
  if (!product) return { title: "Produkt nicht gefunden" };
  const description = product.teaser || product.subtitle || undefined;
  const url = `/shop/${product.slug}`;
  // Ohne eigene Angaben erbte die Seite die Vorschau der Startseite
  // (Titel, Bild und URL „/“) — geteilte Produktlinks zeigten das Produkt nicht.
  return {
    title: product.title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      url,
      title: `${product.title} · Konglomerat Shop`,
      description,
      siteName: "Konglomerat Shop",
      locale: "de_DE",
      ...(product.shareImage ? { images: [shareImageMetadata(product.shareImage)] } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: `${product.title} · Konglomerat Shop`,
      description,
      ...(product.shareImage ? { images: [product.shareImage.url] } : {}),
    },
  };
};

export default async function ShopProductPage({ params }: Readonly<{ params: Params }>) {
  const product = await loadShopProduct((await params).slug).catch(() => null);
  if (!product) notFound();

  const [mainImage, ...gallery] = product.images;
  const faq = product.faq.length > 0 ? product.faq : SHOP_DEFAULT_FAQ;
  const lightboxImages: ShopLightboxImage[] = [
    ...product.images,
    ...product.buildSteps.flatMap((step, index) =>
      step.image ? [{ ...step.image, caption: `Schritt ${index + 1}: ${step.title}` }] : [],
    ),
  ];

  return (
    <ShopLightbox images={lightboxImages}>
      <div className="flex flex-col gap-14 pt-6">
        <section className="flex flex-col gap-6">
          <div className="flex">
            <Button href="/shop" kind="tertiary" size="small">
              Zurück zur Übersicht
            </Button>
          </div>

          <div className="grid items-start gap-12 md:grid-cols-2">
            <ZoomableShopPicture
              image={mainImage}
              placeholder={`Foto ${product.title}`}
              className="aspect-[4/3]"
            />
            <div className="flex min-w-0 flex-col gap-5">
              <ProductBadges product={product} />
              <div className="flex flex-wrap items-baseline justify-between gap-4">
                <div className="flex flex-col gap-1">
                  <h1 className="m-0 font-display text-[length:var(--ui-size-title)] leading-[var(--ui-line-title)] font-black">
                    {product.title}
                  </h1>
                  {product.subtitle ? <span>{product.subtitle}</span> : null}
                </div>
                <span className="knglmrt-value">{productPriceText(product)}</span>
              </div>
              {product.teaser ? (
                <p className="m-0 max-w-[46ch] text-pretty">{product.teaser}</p>
              ) : null}
              <ProductBuyBox product={product} />
            </div>
          </div>

          {gallery.length > 0 ? (
            <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))] gap-3 p-0">
              {gallery.map((image) => (
                <li key={image.url}>
                  <ZoomableShopPicture image={image} placeholder="" className="aspect-square" />
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        {product.description.length > 0 || product.specs.length > 0 ? (
          <section className="grid items-start gap-12 knglmrt-border-t pt-6 md:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-3">
              <h2 className="knglmrt-card-title m-0">Beschreibung</h2>
              {product.description.map((paragraph) => (
                <p key={paragraph} className="m-0 max-w-[60ch] text-pretty">
                  <LinkedText text={paragraph} />
                </p>
              ))}
            </div>
            {product.specs.length > 0 ? (
              <dl className="m-0 min-w-0 knglmrt-border">
                <div className="knglmrt-label knglmrt-border-b px-4 py-2.5">Technische Daten</div>
                {product.specs.map((spec) => (
                  <div
                    key={spec.label}
                    className="grid grid-cols-[minmax(120px,160px)_minmax(0,1fr)] gap-4 border-b border-[var(--knglmrt-dark-30)] px-4 py-2.5 last:border-b-0"
                  >
                    <dt className="text-muted-foreground">{spec.label}</dt>
                    <dd className="m-0">{spec.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </section>
        ) : null}

        {product.buildSteps.length > 0 ? (
          <section className="flex flex-col gap-6 knglmrt-border-t pt-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-col gap-1">
                <h2 className="knglmrt-card-title m-0">Bauanleitung</h2>
                {product.buildIntro ? <span>{product.buildIntro}</span> : null}
              </div>
              {product.buildPdfUrl ? (
                <Button
                  href={product.buildPdfUrl}
                  kind="secondary"
                  size="small"
                  target="_blank"
                  rel="noreferrer"
                >
                  Anleitung als PDF
                </Button>
              ) : null}
            </div>
            <ol className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-x-6 gap-y-8 p-0">
              {product.buildSteps.map((step, index) => (
                <li key={`${index}-${step.title}`} className="flex min-w-0 flex-col gap-2.5">
                  <ZoomableShopPicture
                    image={step.image}
                    placeholder={`Schritt ${index + 1}`}
                    className="aspect-[4/3]"
                  />
                  <div className="flex items-baseline gap-2.5">
                    <span className="knglmrt-num font-bold text-primary">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className="font-bold">{step.title}</span>
                  </div>
                  {step.text ? <span className="text-pretty">{step.text}</span> : null}
                </li>
              ))}
            </ol>
            {product.safetyNote ? (
              <Notice tone="gelb" faceNumber={19}>
                {product.safetyNote}
              </Notice>
            ) : null}
          </section>
        ) : null}

        <section className="flex max-w-[760px] flex-col knglmrt-border-t pt-6">
          <h2 className="knglmrt-card-title m-0 mb-3">Häufige Fragen</h2>
          {faq.map((entry) => (
            <details
              key={entry.question}
              className="group border-t border-[var(--knglmrt-ink)] [&_summary::-webkit-details-marker]:hidden"
            >
              <summary className="flex cursor-pointer list-none items-baseline justify-between gap-4 py-3.5 font-bold">
                {entry.question}
                <span aria-hidden className="knglmrt-num text-primary group-open:hidden">
                  +
                </span>
                <span aria-hidden className="knglmrt-num hidden text-primary group-open:inline">
                  −
                </span>
              </summary>
              <p className="m-0 max-w-[64ch] pb-4 text-pretty">
                <LinkedText text={entry.answer} />
              </p>
            </details>
          ))}
        </section>

        <ShopInfo />
      </div>
    </ShopLightbox>
  );
}
