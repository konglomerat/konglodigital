"use client";

// Kasse: Kontakt mit Anschrift (Campai braucht sie für die Rechnung),
// Abholung bestätigen, Zahlart wählen. PayPal leitet direkt weiter; Vorkasse
// landet auf der Bestätigungsseite mit den Überweisungsdaten.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import Button from "@/components/knglmrt/Button";
import Choice from "@/components/knglmrt/Choice";
import { cn } from "@/components/knglmrt/FieldShell";
import Field from "@/components/knglmrt/Field";
import Notice from "@/components/knglmrt/Notice";
import { SHOP_LEGAL_LINKS, SHOP_PICKUP } from "@/lib/shop/config";
import { formatEuro, includedVatCents, isValidEmail, SHOP_VAT_RATE } from "@/lib/shop/format";
import type { ShopCustomerType, ShopPaymentMethod } from "@/lib/shop/types";
import type { ShopOrderResponse } from "@/app/api/shop/orders/route";
import type { ShopCouponCheckResponse } from "@/app/api/shop/coupons/check/route";
import type { ShopCancelResponse } from "@/app/api/shop/orders/[token]/cancel/route";

import { useShopCart } from "../ShopCart";

type Form = {
  companyName: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  addressLine: string;
  zip: string;
  city: string;
};

type FieldKey = keyof Form | "pickupConfirmed" | "termsAccepted" | "cart" | "couponCode";

type AppliedCoupon = { code: string; discountCents: number };

const EMPTY: Form = {
  companyName: "",
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  addressLine: "",
  zip: "",
  city: "",
};

const localErrors = (form: Form, customerType: ShopCustomerType, pickup: boolean, terms: boolean) => {
  const errors: Partial<Record<FieldKey, string>> = {};
  if (customerType === "company" && !form.companyName.trim()) {
    errors.companyName = "Bitte gib den Firmennamen für die Rechnung an.";
  }
  if (!form.firstName.trim()) errors.firstName = "Bitte gib deinen Vornamen an.";
  if (!form.lastName.trim()) errors.lastName = "Bitte gib deinen Nachnamen an.";
  if (!isValidEmail(form.email)) errors.email = "Hierhin schicken wir die Abholinfo.";
  if (!form.addressLine.trim()) errors.addressLine = "Für die Rechnung brauchen wir deine Anschrift.";
  if (!/^\d{5}$/.test(form.zip.trim())) errors.zip = "Bitte eine fünfstellige PLZ.";
  if (!form.city.trim()) errors.city = "Bitte gib deinen Ort an.";
  if (!pickup) errors.pickupConfirmed = "Bitte bestätige die Abholung – Versand bieten wir nicht an.";
  if (!terms) errors.termsAccepted = "Ohne Haken dürfen wir leider nicht verkaufen.";
  return errors;
};

function Step({ nr, title, children }: Readonly<{ nr: number; title: string; children: ReactNode }>) {
  return (
    <div className="flex flex-col gap-4 knglmrt-border-b px-6 py-5 last:border-b-0">
      <div className="flex items-baseline gap-2.5">
        <span className="knglmrt-num text-primary">{nr}</span>
        <span className="font-bold">{title}</span>
      </div>
      {children}
    </div>
  );
}

function PaymentCard({
  active,
  onSelect,
  label,
  disabled,
  children,
}: Readonly<{
  active: boolean;
  onSelect: () => void;
  label: string;
  disabled?: boolean;
  children: ReactNode;
}>) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 px-4 py-3.5 transition",
        active
          ? "bg-primary-soft shadow-[inset_0_0_0_2px_var(--primary)]"
          : "bg-card shadow-[inset_0_0_0_1px_var(--knglmrt-dark-30)]",
        disabled && "opacity-50",
      )}
    >
      <Choice
        kind="radio"
        name="payment"
        label={label}
        checked={active}
        disabled={disabled}
        onChange={onSelect}
      />
      <span className="text-pretty">{children}</span>
    </div>
  );
}

export default function CheckoutForm({
  paypalAvailable,
  paypalReturn,
  abandonedOrderToken,
}: Readonly<{
  paypalAvailable: boolean;
  /** Zurück von PayPal ohne Zahlung. */
  paypalReturn: "abgebrochen" | "abgelehnt" | null;
  /** Die liegen gebliebene Bestellung; wird storniert, damit Bestand und Gutschein frei sind. */
  abandonedOrderToken: string | null;
}>) {
  const router = useRouter();
  const { ready, rows, lines, totalCents } = useShopCart();
  const [form, setForm] = useState<Form>(EMPTY);
  const [customerType, setCustomerType] = useState<ShopCustomerType>("private");
  const [pickup, setPickup] = useState(false);
  const [terms, setTerms] = useState(false);
  const [payment, setPayment] = useState<ShopPaymentMethod>(paypalAvailable ? "paypal" : "vorkasse");
  const [website, setWebsite] = useState("");
  const [tried, setTried] = useState(false);
  const [serverErrors, setServerErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [couponInput, setCouponInput] = useState("");
  const [coupon, setCoupon] = useState<AppliedCoupon | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [checkingCoupon, setCheckingCoupon] = useState(false);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const releasing = useRef(false);

  // Die abgebrochene PayPal-Bestellung stornieren. Ohne das hielte sie
  // Bestand und Gutschein bis zum Ablauf der Reservierung fest, und ein
  // neuer Versuch scheiterte an „ausverkauft“ oder „aufgebraucht“.
  useEffect(() => {
    if (!abandonedOrderToken || releasing.current) return;
    releasing.current = true;
    void (async () => {
      const result = (await fetch(
        `/api/shop/orders/${encodeURIComponent(abandonedOrderToken)}/cancel`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: paypalReturn }),
        },
      )
        .then((response) => response.json())
        .catch(() => null)) as ShopCancelResponse | null;
      if (result?.ok && "redirect" in result) {
        // Doch bezahlt (etwa in einem zweiten Tab).
        router.replace(result.redirect);
        return;
      }
      // Token aus der Adresse nehmen, damit ein Neuladen nichts wiederholt.
      router.replace(`/shop/kasse?paypal=${paypalReturn ?? "abgebrochen"}`, { scroll: false });
    })();
  }, [abandonedOrderToken, paypalReturn, router]);

  const errors = tried
    ? { ...localErrors(form, customerType, pickup, terms), ...serverErrors }
    : serverErrors;
  const set = (key: keyof Form) => (event: React.ChangeEvent<HTMLInputElement>) => {
    setForm((current) => ({ ...current, [key]: event.target.value }));
    setServerErrors((current) => ({ ...current, [key]: undefined }));
  };

  const available = rows.filter((row) => !row.unavailable);
  const discountCents = coupon ? Math.min(coupon.discountCents, totalCents) : 0;
  const payableCents = totalCents - discountCents;

  // Nur ein Code je Bestellung: Ein neuer ersetzt den alten. Ändert sich der
  // Warenkorb, rechnet der Server den Rabatt neu (Prozent, Mindestwert).
  const checkCoupon = async (code: string) => {
    setCheckingCoupon(true);
    setCouponError(null);
    try {
      const response = await fetch("/api/shop/coupons/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, cart: linesRef.current }),
      });
      const result = (await response.json().catch(() => null)) as ShopCouponCheckResponse | null;
      if (!result?.ok) {
        setCoupon(null);
        setCouponError(result && !result.ok ? result.error : "Der Gutschein ließ sich nicht prüfen.");
        return;
      }
      setCoupon({ code: result.code, discountCents: result.discountCents });
      setCouponInput("");
    } catch {
      setCouponError("Keine Verbindung.");
    } finally {
      setCheckingCoupon(false);
    }
  };

  const appliedCode = coupon?.code ?? null;
  useEffect(() => {
    if (appliedCode && totalCents > 0) void checkCoupon(appliedCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [totalCents]);

  if (!ready) return <div className="h-60 animate-pulse bg-muted" aria-busy />;
  if (available.length === 0) {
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

  const submit = async () => {
    setTried(true);
    setSubmitError(null);
    setServerErrors({});
    if (Object.keys(localErrors(form, customerType, pickup, terms)).length > 0) return;
    setSubmitting(true);
    try {
      const response = await fetch("/api/shop/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checkout: {
            ...form,
            customerType,
            companyName: customerType === "company" ? form.companyName : "",
            pickupConfirmed: pickup,
            termsAccepted: terms,
            paymentMethod: payment,
            couponCode: coupon?.code ?? "",
          },
          cart: lines,
          website,
        }),
      });
      const result = (await response.json().catch(() => null)) as ShopOrderResponse | null;
      if (!result?.ok) {
        setServerErrors((result?.fieldErrors ?? {}) as Partial<Record<FieldKey, string>>);
        if (result?.fieldErrors?.couponCode) {
          setCoupon(null);
          setCouponError(result.fieldErrors.couponCode);
        }
        setSubmitError(result?.error ?? "Die Bestellung hat nicht geklappt. Bitte versuche es noch einmal.");
        setSubmitting(false);
        return;
      }
      if (/^https?:\/\//.test(result.redirect)) {
        // Zu PayPal. Der Warenkorb bleibt, bis die Zahlung durch ist.
        window.location.assign(result.redirect);
        return;
      }
      router.push(result.redirect);
    } catch {
      setSubmitError("Keine Verbindung. Bitte versuche es gleich noch einmal.");
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-wrap items-start gap-12">
      <div className="min-w-0 flex-[999_1_560px] knglmrt-border">
        <Step nr={1} title="Kontakt">
          <div className="flex flex-wrap gap-x-6 gap-y-2" role="radiogroup" aria-label="Bestellung als">
            <Choice
              kind="radio"
              name="customerType"
              label="Privat"
              checked={customerType === "private"}
              onChange={() => setCustomerType("private")}
            />
            <Choice
              kind="radio"
              name="customerType"
              label="Firma"
              checked={customerType === "company"}
              onChange={() => setCustomerType("company")}
            />
          </div>
          <div className="grid gap-3.5 sm:grid-cols-2">
            {customerType === "company" ? (
              <Field
                label="Firmenname"
                required
                autoComplete="organization"
                value={form.companyName}
                onChange={set("companyName")}
                error={errors.companyName}
                hint="Steht als Empfänger auf der Rechnung, du als Ansprechperson."
                className="sm:col-span-2"
              />
            ) : null}
            <Field label="Vorname" required autoComplete="given-name" value={form.firstName} onChange={set("firstName")} error={errors.firstName} />
            <Field label="Nachname" required autoComplete="family-name" value={form.lastName} onChange={set("lastName")} error={errors.lastName} />
            <Field label="E-Mail" required type="email" autoComplete="email" value={form.email} onChange={set("email")} error={errors.email} />
            <Field label="Telefon (optional)" kind="mono" type="tel" autoComplete="tel" value={form.phone} onChange={set("phone")} />
            <Field
              label="Straße und Hausnummer"
              required
              autoComplete="street-address"
              value={form.addressLine}
              onChange={set("addressLine")}
              error={errors.addressLine}
              hint="Für die Rechnung – wir versenden nicht."
              className="sm:col-span-2"
            />
            <Field label="PLZ" required kind="mono" inputMode="numeric" autoComplete="postal-code" value={form.zip} onChange={set("zip")} error={errors.zip} />
            <Field label="Ort" required autoComplete="address-level2" value={form.city} onChange={set("city")} error={errors.city} />
          </div>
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
        </Step>

        <Step nr={2} title="Abholung">
          <div className="flex flex-col gap-1 bg-primary-soft px-4 py-3.5">
            <span className="font-bold">{SHOP_PICKUP.name}</span>
            <span>
              {SHOP_PICKUP.street}, {SHOP_PICKUP.city}
            </span>
            <span className="mt-1.5 text-pretty">
              Wir versenden nicht. Sobald deine Bestellung bereitliegt, schreiben wir dir eine Mail
              mit den Abholzeiten.
            </span>
          </div>
          <Choice
            kind="checkbox"
            label="Ich hole meine Bestellung im Konglomerat in Dresden ab."
            checked={pickup}
            onChange={() => setPickup((value) => !value)}
          />
          {errors.pickupConfirmed ? <span className="text-primary">{errors.pickupConfirmed}</span> : null}
        </Step>

        <Step nr={3} title="Bezahlung">
          <div className="grid gap-3 sm:grid-cols-2">
            <PaymentCard
              label="PayPal"
              active={payment === "paypal"}
              disabled={!paypalAvailable}
              onSelect={() => setPayment("paypal")}
            >
              {paypalAvailable
                ? "Du wirst zu PayPal weitergeleitet und zahlst dort – mit PayPal-Konto oder Karte. Danach ist deine Bestellung sofort reserviert."
                : "Gerade nicht verfügbar."}
            </PaymentCard>
            <PaymentCard
              label="Vorkasse per Überweisung"
              active={payment === "vorkasse"}
              onSelect={() => setPayment("vorkasse")}
            >
              Du bekommst unsere Bankverbindung nach der Bestellung. Wir legen alles zurück, sobald
              das Geld da ist.
            </PaymentCard>
          </div>
          <div className="flex flex-col gap-1.5 pt-2">
            <Choice
              kind="checkbox"
              label="Ich akzeptiere die AGB und habe die Widerrufsbelehrung gelesen."
              checked={terms}
              onChange={() => setTerms((value) => !value)}
            />
            <div className="flex flex-wrap gap-3.5 pl-[30px]">
              <Link href={SHOP_LEGAL_LINKS.agb} target="_blank" className="text-primary underline">
                AGB
              </Link>
              <Link href={SHOP_LEGAL_LINKS.widerruf} target="_blank" className="text-primary underline">
                Widerrufsbelehrung
              </Link>
              <Link href={SHOP_LEGAL_LINKS.datenschutz} target="_blank" className="text-primary underline">
                Datenschutz
              </Link>
            </div>
            {errors.termsAccepted ? <span className="text-primary">{errors.termsAccepted}</span> : null}
          </div>
        </Step>
      </div>

      <aside className="flex min-w-0 flex-[1_1_280px] flex-col gap-3 bg-muted px-6 py-5 lg:sticky lg:top-[150px]">
        <span className="knglmrt-label">Deine Bestellung</span>
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {available.map((row) => (
            <li key={row.key} className="flex justify-between gap-3">
              <span className="min-w-0 flex-auto">
                {row.qty} × {row.product.title}
                {row.variant ? ` · ${row.variant}` : ""}
              </span>
              <span className="knglmrt-num flex-none whitespace-nowrap">{formatEuro(row.totalCents)}</span>
            </li>
          ))}
        </ul>
        <div className="flex justify-between gap-3">
          <span>Versand</span>
          <span>entfällt</span>
        </div>
        {coupon ? (
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 flex-auto">
              Gutschein <span className="knglmrt-num font-bold">{coupon.code}</span>{" "}
              <button
                type="button"
                onClick={() => {
                  setCoupon(null);
                  setCouponError(null);
                }}
                className="cursor-pointer border-0 bg-transparent p-0 text-primary underline"
              >
                entfernen
              </button>
            </span>
            <span className="knglmrt-num flex-none whitespace-nowrap text-primary">
              −{formatEuro(discountCents)}
            </span>
          </div>
        ) : (
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (couponInput.trim()) void checkCoupon(couponInput);
            }}
          >
            <Field
              label="Gutscheincode"
              kind="mono"
              autoComplete="off"
              value={couponInput}
              onChange={(event) => {
                setCouponInput(event.target.value.toUpperCase());
                setCouponError(null);
              }}
              className="min-w-0 flex-auto"
            />
            <Button type="submit" kind="secondary" loading={checkingCoupon} disabled={!couponInput.trim()}>
              Einlösen
            </Button>
          </form>
        )}
        {couponError ? <span className="text-primary">{couponError}</span> : null}
        <div className="flex items-baseline justify-between gap-3 knglmrt-border-t pt-3">
          <span className="font-bold">Gesamt</span>
          <span className="knglmrt-value">{formatEuro(payableCents)}</span>
        </div>
        <span className="-mt-2 self-end text-muted-foreground">
          inkl. {SHOP_VAT_RATE} % MwSt. ({formatEuro(includedVatCents(payableCents))})
        </span>
        {paypalReturn ? (
          <span className="text-pretty">
            {paypalReturn === "abgelehnt"
              ? "PayPal hat die Zahlung abgelehnt, es wurde nichts abgebucht."
              : "Die PayPal-Zahlung wurde abgebrochen."}{" "}
            Du kannst es noch einmal versuchen oder Vorkasse wählen.
          </span>
        ) : null}
        {submitError ? <span className="text-primary">{submitError}</span> : null}
        {errors.cart ? <span className="text-primary">{errors.cart}</span> : null}
        <Button kind="emphasis" fullWidth className="mt-2" loading={submitting} onClick={submit}>
          {/* § 312j Abs. 3 BGB: Der Knopf, der die Bestellung abschickt, muss
              die Zahlungspflicht eindeutig nennen — auch wenn danach PayPal kommt. */}
          {payment === "paypal" ? "Zahlungspflichtig bestellen – weiter zu PayPal" : "Zahlungspflichtig bestellen"}
        </Button>
        <Button href="/shop/warenkorb" kind="tertiary" size="small" className="self-start">
          Zurück zum Warenkorb
        </Button>
      </aside>
    </div>
  );
}
