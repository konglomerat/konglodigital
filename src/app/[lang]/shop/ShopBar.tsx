"use client";

// Die Leiste unter der Topnav: wo im Ablauf man steht (Shop / Warenkorb /
// Kasse / Bestätigung), rechts der Warenkorb mit Zähler und Summe. Die
// Schritte sind Links, soweit es ein Ziel gibt: Kasse nur mit vollem
// Warenkorb, die Bestätigung nie (sie hängt an einer Bestellung).
import Link from "next/link";
import { usePathname } from "next/navigation";

import Button from "@/components/knglmrt/Button";
import { cn } from "@/components/knglmrt/FieldShell";
import { stripLocalePrefix } from "@/i18n/config";
import { formatEuro } from "@/lib/shop/format";

import { useShopCart } from "./ShopCart";

const STEPS = [
  { key: "shop", label: "Shop", href: "/shop" },
  { key: "warenkorb", label: "Warenkorb", href: "/shop/warenkorb" },
  { key: "kasse", label: "Kasse", href: "/shop/kasse" },
  { key: "bestellung", label: "Bestätigung", href: null },
] as const;

const currentStep = (pathname: string) => {
  const segment = pathname.split("/")[2] ?? "";
  if (segment === "warenkorb" || segment === "kasse" || segment === "bestellung") {
    return segment;
  }
  return "shop";
};

export default function ShopBar() {
  const pathname = stripLocalePrefix(usePathname() ?? "/shop").pathname;
  const step = currentStep(pathname);
  const { count, totalCents, ready } = useShopCart();
  const hasCart = ready && count > 0;

  return (
    <div className="sticky top-[61px] z-30 -mx-3 -mt-4 mb-2 knglmrt-border-b bg-background md:-mx-7 md:-mt-10 lg:top-[71px]">
      <div className="mx-auto flex max-w-[1204px] flex-wrap items-center justify-between gap-x-6 gap-y-3 px-3 py-3 md:max-w-[1236px] md:px-7">
        <ol className="m-0 flex list-none flex-wrap items-center gap-2.5 p-0" aria-label="Bestellschritte">
          {STEPS.map((entry, index) => {
            const isCurrent = entry.key === step;
            // Auf einer Produktseite ist „Shop“ der aktuelle Schritt, führt
            // aber trotzdem zurück zur Übersicht.
            const href =
              entry.href === null ||
              pathname === entry.href ||
              (entry.key === "kasse" && !hasCart)
                ? null
                : entry.href;
            const className = cn(
              "knglmrt-label",
              isCurrent ? "text-primary" : "font-normal! text-muted-foreground",
            );
            return (
              <li key={entry.key} className="flex items-center gap-2.5">
                {index > 0 ? (
                  <span aria-hidden className="knglmrt-num text-muted-foreground">
                    /
                  </span>
                ) : null}
                {href ? (
                  <Link
                    href={href}
                    aria-current={isCurrent ? "step" : undefined}
                    className={cn(
                      className,
                      "no-underline underline-offset-4 transition hover:text-primary hover:underline",
                    )}
                  >
                    {entry.label}
                  </Link>
                ) : (
                  <span aria-current={isCurrent ? "step" : undefined} className={className}>
                    {entry.label}
                  </span>
                )}
              </li>
            );
          })}
        </ol>

        <div className="flex items-center gap-3">
          <Link
            href="/shop/warenkorb"
            className="flex min-h-11 items-center gap-2.5 knglmrt-border px-3 font-bold text-foreground no-underline transition hover:bg-primary-soft"
          >
            <span>Warenkorb</span>
            <span
              className={cn(
                "knglmrt-num flex h-6 min-w-6 items-center justify-center px-1.5 font-bold text-[var(--knglmrt-paper)]",
                hasCart ? "bg-primary" : "bg-muted-foreground",
              )}
              aria-label={`${hasCart ? count : 0} Artikel`}
            >
              {hasCart ? count : 0}
            </span>
            {hasCart ? <span className="knglmrt-num">{formatEuro(totalCents)}</span> : null}
          </Link>
          {hasCart && (step === "shop" || step === "warenkorb") ? (
            <Button href="/shop/kasse" kind="primary" size="small">
              Zur Kasse
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
