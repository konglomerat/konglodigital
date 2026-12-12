// Kleine Bausteine, die mehrere Shop-Seiten teilen. Ohne Hooks, damit sie in
// Server- und Client-Komponenten passen.
import Badge, { type BadgeTone } from "@/components/knglmrt/Badge";
import Divider from "@/components/knglmrt/Divider";
import { cn } from "@/components/knglmrt/FieldShell";
import { SHOP_PICKUP } from "@/lib/shop/config";
import { formatEuro } from "@/lib/shop/format";
import { isPurchasable, type ShopImage, type ShopProduct } from "@/lib/shop/types";

export const productStatusBadge = (
  product: ShopProduct,
): { tone: BadgeTone; label: string } => {
  if (isPurchasable(product)) return { tone: "gebucht", label: "Verfügbar" };
  if (product.status === "soldout" || (product.status === "available" && product.remaining === 0)) {
    return { tone: "offen", label: "Ausverkauft" };
  }
  return { tone: "neu", label: "Bald erhältlich" };
};

export const productPriceText = (product: ShopProduct) =>
  product.priceCents ? formatEuro(product.priceCents) : "Preis folgt";

export function ProductBadges({ product }: Readonly<{ product: ShopProduct }>) {
  const status = productStatusBadge(product);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone={status.tone}>{status.label}</Badge>
      <Badge tone="kontur">Nur Abholung</Badge>
      {isPurchasable(product) && product.remaining !== null && product.remaining <= 5 ? (
        <Badge tone="wartet">Noch {product.remaining}</Badge>
      ) : null}
    </div>
  );
}

/** Foto oder, solange keins da ist, die graue Fläche aus dem Entwurf. */
export function ShopPicture({
  image,
  placeholder,
  className,
  imgClassName,
}: Readonly<{
  image: ShopImage | null | undefined;
  placeholder: string;
  className?: string;
  imgClassName?: string;
}>) {
  return (
    <div className={cn("relative w-full overflow-hidden bg-muted", className)}>
      {image ? (
        // CMS-Medien kommen je nach Storage-Adapter ohne Maße an.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image.url}
          alt={image.alt}
          loading="lazy"
          className={cn("absolute inset-0 h-full w-full object-cover", imgClassName)}
        />
      ) : (
        <span className="absolute inset-0 flex items-center justify-center p-4 text-center text-muted-foreground">
          {placeholder}
        </span>
      )}
    </div>
  );
}

export function ShopInfo() {
  return (
    <section className="flex flex-col gap-6 pt-4 pb-6">
      <Divider number={2} color="var(--knglmrt-pink-100)" />
      <div className="grid gap-10 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <span className="knglmrt-label">Abholung, kein Versand</span>
          <p className="m-0 text-pretty">
            Alles holst du bei uns ab: {SHOP_PICKUP.name}, {SHOP_PICKUP.street},{" "}
            {SHOP_PICKUP.city}. Wir schreiben dir, sobald deine Bestellung bereitliegt.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="knglmrt-label">Bezahlung</span>
          <p className="m-0 text-pretty">
            Online mit PayPal oder per Vorkasse-Überweisung. Bei Vorkasse legen wir deine
            Bestellung zurück, sobald das Geld da ist.
          </p>
        </div>
      </div>
    </section>
  );
}

/** Ein Produktbild als og:image, mit Maßen, sobald das CMS sie kennt. */
export const shareImageMetadata = (image: ShopImage) => ({
  url: image.url,
  alt: image.alt,
  ...(image.width && image.height ? { width: image.width, height: image.height } : {}),
});
