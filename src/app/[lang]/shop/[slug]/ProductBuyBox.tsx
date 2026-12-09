"use client";

// Kaufbereich der Detailseite. Verfügbar: Motiv wählen (Radio), Anzahl, in
// den Warenkorb. Noch nicht erhältlich: Motive ankreuzen und auf die
// Warteliste — wir schreiben genau einmal, sobald es da ist.
import { useState } from "react";

import Button from "@/components/knglmrt/Button";
import Choice from "@/components/knglmrt/Choice";
import Field from "@/components/knglmrt/Field";
import Notice from "@/components/knglmrt/Notice";
import Stepper from "@/components/knglmrt/Stepper";
import { formatEuro, isValidEmail } from "@/lib/shop/format";
import { isPurchasable, type ShopProduct } from "@/lib/shop/types";
import type { ShopWaitlistResponse } from "@/app/api/shop/waitlist/route";

import { useShopCart } from "../ShopCart";
import { ShopPicture } from "../ShopParts";

export default function ProductBuyBox({ product }: Readonly<{ product: ShopProduct }>) {
  const purchasable = isPurchasable(product);
  const hasVariants = product.variants.length > 0;
  const { add, totalCents } = useShopCart();

  const [selected, setSelected] = useState<string[]>(
    purchasable && hasVariants ? [product.variants[0].label] : [],
  );
  const toggle = (label: string) =>
    setSelected((current) =>
      purchasable
        ? [label]
        : current.includes(label)
          ? current.filter((entry) => entry !== label)
          : [...current, label],
    );

  const maxQty = Math.max(
    1,
    Math.min(product.maxPerOrder, product.remaining ?? product.maxPerOrder),
  );
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(0);

  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [tried, setTried] = useState(false);
  const [sending, setSending] = useState(false);
  const [waitError, setWaitError] = useState<string | null>(null);
  const [joined, setJoined] = useState<string[] | null>(null);

  const emailError = tried && !isValidEmail(email) ? "Bitte gib eine gültige E-Mail an." : undefined;
  const variantError =
    tried && hasVariants && selected.length === 0 ? "Bitte kreuz mindestens ein Motiv an." : undefined;

  const joinWaitlist = async () => {
    setTried(true);
    setWaitError(null);
    if (!isValidEmail(email) || (hasVariants && selected.length === 0)) return;
    setSending(true);
    try {
      const response = await fetch("/api/shop/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: product.id, variants: selected, email, website }),
      });
      const result = (await response.json().catch(() => null)) as ShopWaitlistResponse | null;
      if (!result?.ok) {
        setWaitError(result?.error ?? "Das hat nicht geklappt. Bitte versuche es später noch einmal.");
        return;
      }
      setJoined(result.variants);
    } catch {
      setWaitError("Keine Verbindung. Bitte versuche es gleich noch einmal.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {hasVariants ? (
        <fieldset className="m-0 grid grid-cols-3 gap-3 border-0 p-0">
          <legend className="sr-only">{purchasable ? "Motiv wählen" : "Motive ankreuzen"}</legend>
          {product.variants.map((variant) => (
            <div key={variant.label} className="flex min-w-0 flex-col gap-2">
              <ShopPicture
                image={variant.image}
                placeholder={variant.label}
                className="aspect-square"
              />
              <Choice
                kind={purchasable ? "radio" : "checkbox"}
                name={`variant-${product.id}`}
                label={variant.label}
                checked={selected.includes(variant.label)}
                onChange={() => toggle(variant.label)}
              />
            </div>
          ))}
        </fieldset>
      ) : null}

      {purchasable ? (
        <>
          <div className="flex flex-wrap items-end gap-3.5">
            <Stepper
              label="Anzahl"
              value={qty}
              min={1}
              max={maxQty}
              onChange={setQty}
              className="w-[140px]"
            />
            <Button
              kind="emphasis"
              onClick={() => {
                add(product.id, hasVariants ? selected[0] ?? product.variants[0].label : "", qty);
                setAdded(qty);
              }}
            >
              In den Warenkorb
            </Button>
          </div>
          {added > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 bg-primary-soft px-4 py-3.5">
              <div className="flex flex-col gap-0.5">
                <span className="font-bold">
                  {added === 1 ? "1 Stück liegt" : `${added} Stück liegen`} im Warenkorb.
                </span>
                <span>
                  Warenkorb gesamt: <span className="knglmrt-num">{formatEuro(totalCents)}</span>
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button href="/shop" kind="tertiary" size="small">
                  Weiter einkaufen
                </Button>
                <Button href="/shop/kasse" kind="primary" size="small">
                  Zur Kasse
                </Button>
              </div>
            </div>
          ) : null}
        </>
      ) : joined ? (
        <Notice tone="gelb" faceNumber={22}>
          Du stehst auf der Liste{joined.length ? ` (${joined.join(", ")})` : ""}. Wir melden uns an{" "}
          {email.trim()}, sobald es da ist.
        </Notice>
      ) : (
        <div className="flex flex-col gap-3.5 bg-primary-soft px-5 py-5">
          <div className="flex flex-col gap-1">
            <span className="font-bold">Warteliste</span>
            <span className="text-pretty">
              {hasVariants
                ? "Kreuz an, welche Motive dich interessieren. Wir schreiben dir, sobald es sie gibt – und sonst nichts."
                : "Die Schwibbögen werden zur Zeit noch von uns hergestellt. Sobald wir die ersten auf Lager haben, bekommst du eine Mail."}
            </span>
          </div>
          {variantError ? <span className="text-primary">{variantError}</span> : null}
          <div className="flex flex-wrap items-start gap-3">
            <Field
              label="E-Mail"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              error={emailError}
              className="flex-[1_1_240px]"
            />
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden
              className="hidden"
              value={website}
              onChange={(event) => setWebsite(event.target.value)}
            />
            <Button kind="secondary" onClick={joinWaitlist} loading={sending} className="mt-[26px]">
              Auf die Warteliste
            </Button>
          </div>
          {waitError ? <span className="text-primary">{waitError}</span> : null}
        </div>
      )}
    </div>
  );
}
