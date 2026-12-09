"use client";

// Gutscheine anlegen, abschalten, löschen. Einlösungen zählen Bestellungen,
// die offen oder bezahlt sind; abgebrochene geben den Code wieder frei.
import { useState } from "react";

import Badge from "@/components/knglmrt/Badge";
import Button from "@/components/knglmrt/Button";
import Field from "@/components/knglmrt/Field";
import { SegmentedControl } from "@/components/knglmrt/SegmentedControl";
import { euroInputToCents, sanitizeEuroInput } from "@/lib/euro-input";
import { describeCoupon, MIN_PAYABLE_CENTS, normalizeCouponCode } from "@/lib/shop/coupons";
import { formatEuro } from "@/lib/shop/format";
import type { ShopCoupon, ShopCouponKind } from "@/lib/shop/types";
import type { ShopCouponCreateRequest, ShopCouponResponse } from "@/app/api/admin/shop/coupons/route";
import type { ShopCouponDeleteResponse } from "@/app/api/admin/shop/coupons/[id]/route";

const day = (value: string) =>
  new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeZone: "Europe/Berlin" }).format(
    new Date(value),
  );

/** validUntil ist Mitternacht des Folgetags; angezeigt wird der letzte gültige Tag. */
const lastDay = (value: string) => day(new Date(new Date(value).getTime() - 1).toISOString());

const couponState = (coupon: ShopCoupon, now: Date) => {
  if (!coupon.active) return { label: "Deaktiviert", tone: "neutral" as const };
  if (coupon.validUntil && new Date(coupon.validUntil) < now) {
    return { label: "Abgelaufen", tone: "neutral" as const };
  }
  if (coupon.maxRedemptions !== null && coupon.redemptions >= coupon.maxRedemptions) {
    return { label: "Aufgebraucht", tone: "neutral" as const };
  }
  if (coupon.validFrom && new Date(coupon.validFrom) > now) {
    return { label: "Geplant", tone: "wartet" as const };
  }
  return { label: "Aktiv", tone: "gebucht" as const };
};

type Draft = {
  code: string;
  kind: ShopCouponKind;
  percent: string;
  amount: string;
  validFrom: string;
  validUntil: string;
  maxRedemptions: string;
  minOrder: string;
  note: string;
};

const EMPTY: Draft = {
  code: "",
  kind: "percent",
  percent: "",
  amount: "",
  validFrom: "",
  validUntil: "",
  maxRedemptions: "",
  minOrder: "",
  note: "",
};

function CreateForm({ onCreated }: Readonly<{ onCreated: (coupon: ShopCoupon) => void }>) {
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof Draft) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setDraft((current) => ({ ...current, [key]: event.target.value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const value =
      draft.kind === "percent"
        ? Number.parseInt(draft.percent, 10)
        : euroInputToCents(draft.amount);
    if (!value || value <= 0) {
      setError("Bitte gib einen Rabatt an.");
      return;
    }
    const minOrderCents = draft.minOrder.trim() ? euroInputToCents(draft.minOrder) : null;
    if (draft.minOrder.trim() && !minOrderCents) {
      setError("Mindestbestellwert bitte als Betrag, z. B. 30,00.");
      return;
    }
    const maxRedemptions = draft.maxRedemptions.trim()
      ? Number.parseInt(draft.maxRedemptions, 10)
      : null;
    const payload: ShopCouponCreateRequest = {
      code: draft.code,
      kind: draft.kind,
      value,
      validFrom: draft.validFrom || undefined,
      validUntil: draft.validUntil || undefined,
      maxRedemptions: maxRedemptions && maxRedemptions > 0 ? maxRedemptions : null,
      minOrderCents,
      note: draft.note,
    };
    setBusy(true);
    try {
      const response = await fetch("/api/admin/shop/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = (await response.json().catch(() => null)) as ShopCouponResponse | null;
      if (!result?.ok) {
        setError(result && !result.ok ? result.error : "Das hat nicht geklappt.");
        return;
      }
      onCreated(result.coupon);
      setDraft(EMPTY);
    } catch {
      setError("Keine Verbindung.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 knglmrt-border px-5 py-4">
      <h2 className="knglmrt-card-title m-0">Neuer Gutschein</h2>
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        <Field
          label="Code"
          required
          kind="mono"
          value={draft.code}
          onChange={(event) => setDraft((current) => ({ ...current, code: normalizeCouponCode(event.target.value) }))}
          hint="z. B. WINTER25 – Groß-/Kleinschreibung egal"
        />
        <div className="flex flex-col gap-1.5">
          <span className="font-bold">Rabatt</span>
          <SegmentedControl
            value={draft.kind}
            onChange={(kind) => setDraft((current) => ({ ...current, kind }))}
            options={[
              { value: "percent", label: "Prozent" },
              { value: "amount", label: "Betrag" },
            ]}
            size="small"
          />
        </div>
        {draft.kind === "percent" ? (
          <Field
            label="Prozent"
            required
            kind="mono"
            inputMode="numeric"
            value={draft.percent}
            onChange={(event) =>
              setDraft((current) => ({ ...current, percent: event.target.value.replace(/\D/g, "").slice(0, 2) }))
            }
            hint="1–99"
          />
        ) : (
          <Field
            label="Betrag in €"
            required
            kind="mono"
            inputMode="decimal"
            value={draft.amount}
            onChange={(event) =>
              setDraft((current) => ({ ...current, amount: sanitizeEuroInput(event.target.value) }))
            }
            hint={`Mindestens ${formatEuro(MIN_PAYABLE_CENTS)} bleiben zu zahlen.`}
          />
        )}
        <Field label="Gültig ab (optional)" type="date" kind="mono" value={draft.validFrom} onChange={set("validFrom")} />
        <Field label="Gültig bis (optional)" type="date" kind="mono" value={draft.validUntil} onChange={set("validUntil")} hint="einschließlich" />
        <Field
          label="Höchstens einlösbar (optional)"
          kind="mono"
          inputMode="numeric"
          value={draft.maxRedemptions}
          onChange={(event) =>
            setDraft((current) => ({ ...current, maxRedemptions: event.target.value.replace(/\D/g, "").slice(0, 6) }))
          }
          hint="leer = unbegrenzt"
        />
        <Field
          label="Mindestbestellwert in € (optional)"
          kind="mono"
          inputMode="decimal"
          value={draft.minOrder}
          onChange={(event) =>
            setDraft((current) => ({ ...current, minOrder: sanitizeEuroInput(event.target.value) }))
          }
        />
        <Field
          label="Notiz (optional)"
          value={draft.note}
          onChange={set("note")}
          hint="Nur intern, z. B. wofür der Code ist"
          className="sm:col-span-2"
        />
      </div>
      {error ? <p className="m-0 text-primary">{error}</p> : null}
      <Button type="submit" kind="primary" size="small" loading={busy} className="self-start">
        Gutschein anlegen
      </Button>
    </form>
  );
}

function CouponRow({
  coupon,
  onChange,
  onDelete,
}: Readonly<{
  coupon: ShopCoupon;
  onChange: (coupon: ShopCoupon) => void;
  onDelete: () => void;
}>) {
  const [busy, setBusy] = useState<"toggle" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const state = couponState(coupon, new Date());

  const toggle = async () => {
    setBusy("toggle");
    setError(null);
    try {
      const response = await fetch(`/api/admin/shop/coupons/${coupon.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: !coupon.active }),
      });
      const result = (await response.json().catch(() => null)) as ShopCouponResponse | null;
      if (!result?.ok) {
        setError(result && !result.ok ? result.error : "Das hat nicht geklappt.");
        return;
      }
      onChange(result.coupon);
    } catch {
      setError("Keine Verbindung.");
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Gutschein ${coupon.code} löschen?`)) return;
    setBusy("delete");
    setError(null);
    try {
      const response = await fetch(`/api/admin/shop/coupons/${coupon.id}`, { method: "DELETE" });
      const result = (await response.json().catch(() => null)) as ShopCouponDeleteResponse | null;
      if (!result?.ok) {
        setError(result && !result.ok ? result.error : "Das hat nicht geklappt.");
        return;
      }
      onDelete();
    } catch {
      setError("Keine Verbindung.");
    } finally {
      setBusy(null);
    }
  };

  const conditions = [
    coupon.validFrom ? `ab ${day(coupon.validFrom)}` : null,
    coupon.validUntil ? `bis ${lastDay(coupon.validUntil)}` : null,
    coupon.minOrderCents ? `ab ${formatEuro(coupon.minOrderCents)} Bestellwert` : null,
  ].filter(Boolean);

  return (
    <li className="flex flex-col gap-2 knglmrt-border-b px-4 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="knglmrt-num font-bold">{coupon.code}</span>
          <span>−{describeCoupon(coupon)}</span>
          <Badge tone={state.tone}>{state.label}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button kind="secondary" size="small" loading={busy === "toggle"} onClick={toggle}>
            {coupon.active ? "Deaktivieren" : "Aktivieren"}
          </Button>
          {coupon.redemptions === 0 ? (
            <Button kind="danger-secondary" size="small" loading={busy === "delete"} onClick={remove}>
              Löschen
            </Button>
          ) : null}
        </div>
      </div>
      <p className="m-0 text-muted-foreground">
        <span className="knglmrt-num">{coupon.redemptions}</span>
        {coupon.maxRedemptions !== null ? (
          <>
            {" "}von <span className="knglmrt-num">{coupon.maxRedemptions}</span>
          </>
        ) : null}{" "}
        eingelöst
        {conditions.length > 0 ? ` · ${conditions.join(" · ")}` : ""}
        {coupon.note ? ` · ${coupon.note}` : ""}
      </p>
      {error ? <p className="m-0 text-primary">{error}</p> : null}
    </li>
  );
}

export default function CouponsClient({
  initialCoupons,
}: Readonly<{ initialCoupons: ShopCoupon[] }>) {
  const [coupons, setCoupons] = useState(initialCoupons);

  return (
    <div className="flex flex-col gap-6">
      <CreateForm onCreated={(coupon) => setCoupons((current) => [coupon, ...current])} />
      {coupons.length === 0 ? (
        <p className="m-0 text-muted-foreground">Noch keine Gutscheine.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col knglmrt-border p-0">
          {coupons.map((coupon) => (
            <CouponRow
              key={coupon.id}
              coupon={coupon}
              onChange={(next) =>
                setCoupons((current) => current.map((item) => (item.id === next.id ? next : item)))
              }
              onDelete={() => setCoupons((current) => current.filter((item) => item.id !== coupon.id))}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
