"use client";

// Die Positionen: breit eine Zeile je Position unter gemeinsamen Spaltenköpfen,
// schmal je Position ein Block mit eigenen Beschriftungen.
import { faCircleInfo, faPlus, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useRef, useState } from "react";

import Button from "@/components/knglmrt/Button";
import Field from "@/components/knglmrt/Field";
import FieldShell from "@/components/knglmrt/FieldShell";
import NativeSelect from "@/components/knglmrt/NativeSelect";
import { euroAmountValidationMessage } from "@/lib/euro-input";
import {
  formatEuro,
  parseEuroToCents,
  parseQuantity,
  type SalesTaxRate,
  type SalesTotals,
} from "@/lib/sales-document";

import {
  ProductAutocompleteInput,
  type ProductSuggestion,
} from "../../components/ui/product-autocomplete-input";

export type SalesPosition = {
  id: string;
  description: string;
  unit: string;
  quantity: string;
  unitAmountEuro: string;
  taxRate: SalesTaxRate;
  costCenter2: string;
};

export type CostCenterOption = {
  value: string;
  label: string;
};

const ROW_COLUMNS =
  "@min-[640px]:grid-cols-[12px_minmax(0,1fr)_60px_60px_84px_80px_100px_28px]";
const NARROW_LABEL = "@min-[640px]:hidden";

type PositionsEditorProps = {
  positions: SalesPosition[];
  costCenters: CostCenterOption[];
  /** Bereich/Projekt je Position statt einmal fürs ganze Dokument. */
  splitCostCenters: boolean;
  isNet: boolean;
  totals: SalesTotals;
  onUpdate: (id: string, patch: Partial<Omit<SalesPosition, "id">>) => void;
  onProductSelect: (id: string, product: ProductSuggestion) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
};

export default function PositionsEditor({
  positions,
  costCenters,
  splitCostCenters,
  isNet,
  totals,
  onUpdate,
  onProductSelect,
  onAdd,
  onRemove,
}: PositionsEditorProps) {
  const priceLabel = isNet ? "Netto €" : "Brutto €";

  return (
    <div className="@container flex flex-col gap-3">
      <div className="flex flex-col gap-6 bg-muted p-3 @min-[640px]:gap-2">
        <div
          className={`knglmrt-label hidden items-center gap-2 @min-[640px]:grid ${ROW_COLUMNS}`}
        >
          <span />
          <span>Bezeichnung</span>
          <span>Einheit</span>
          <span>Menge</span>
          <span>{priceLabel}</span>
          <span className="flex items-center gap-1">
            Steuer
            <TaxHint />
          </span>
          <span className="text-right">Summe</span>
          <span />
        </div>

        {positions.map((position, index) => {
          const quantity = parseQuantity(position.quantity);
          const unitAmount = parseEuroToCents(position.unitAmountEuro);
          const number = index + 1;

          return (
            <div
              key={position.id}
              role="group"
              aria-label={`Position ${number}`}
              className={`grid grid-cols-2 items-end gap-2 @min-[640px]:items-center ${ROW_COLUMNS}`}
            >
              <span className="knglmrt-num col-span-2 font-bold! text-primary @min-[640px]:col-span-1">
                <span className={NARROW_LABEL}>Position </span>
                {number}
              </span>
              <FieldShell
                as="div"
                label="Bezeichnung"
                className="col-span-2 @min-[640px]:col-span-1"
                labelClassName={NARROW_LABEL}
              >
                <ProductAutocompleteInput
                  aria-label={`Bezeichnung, Position ${number}`}
                  value={position.description}
                  maxLength={200}
                  onChange={(event) =>
                    onUpdate(position.id, { description: event.target.value })
                  }
                  onSelect={(product) => onProductSelect(position.id, product)}
                  placeholder="Tippen oder wählen"
                />
              </FieldShell>
              <Field
                label="Einheit"
                labelClassName={NARROW_LABEL}
                aria-label={`Einheit, Position ${number}`}
                value={position.unit}
                maxLength={40}
                onChange={(event) =>
                  onUpdate(position.id, { unit: event.target.value })
                }
                placeholder="Stk."
              />
              <Field
                label="Menge"
                labelClassName={NARROW_LABEL}
                aria-label={`Menge, Position ${number}`}
                value={position.quantity}
                inputMode="decimal"
                onChange={(event) =>
                  onUpdate(position.id, { quantity: event.target.value })
                }
                placeholder="1"
              />
              <Field
                label={priceLabel}
                labelClassName={NARROW_LABEL}
                aria-label={`Einzelpreis in Euro, Position ${number}`}
                value={position.unitAmountEuro}
                inputMode="decimal"
                title={euroAmountValidationMessage}
                onChange={(event) =>
                  onUpdate(position.id, { unitAmountEuro: event.target.value })
                }
                placeholder="12,50"
              />
              <NativeSelect
                label="Steuer"
                labelClassName={NARROW_LABEL}
                aria-label={`Steuersatz, Position ${number}`}
                value={position.taxRate}
                onChange={(event) =>
                  onUpdate(position.id, {
                    taxRate: event.target.value as SalesTaxRate,
                  })
                }
              >
                <option value="0">0 %</option>
                <option value="7">7 %</option>
                <option value="19">19 %</option>
              </NativeSelect>
              <span className="knglmrt-num whitespace-nowrap py-3 text-left font-bold! @min-[640px]:text-right">
                <span className={`${NARROW_LABEL} font-normal`}>Summe </span>
                {quantity !== null && unitAmount !== null
                  ? formatEuro(Math.round(quantity * unitAmount))
                  : "–"}
              </span>
              <Button
                kind="ghost"
                size="chip"
                iconOnly
                icon={faXmark}
                className="justify-self-end"
                aria-label={`Position ${number} entfernen`}
                title="Position entfernen"
                onClick={() => onRemove(position.id)}
                disabled={positions.length === 1}
              />
              {splitCostCenters ? (
                <NativeSelect
                  className="col-span-2 @min-[640px]:col-start-2 @min-[640px]:col-end-8"
                  aria-label={`Bereich/Projekt, Position ${number}`}
                  value={position.costCenter2}
                  onChange={(event) =>
                    onUpdate(position.id, { costCenter2: event.target.value })
                  }
                  disabled={costCenters.length === 0}
                >
                  {costCenters.map((center) => (
                    <option key={center.value} value={center.value}>
                      {center.label}
                    </option>
                  ))}
                </NativeSelect>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <Button kind="secondary" size="small" icon={faPlus} onClick={onAdd}>
          Position
        </Button>
        <dl className="m-0 grid grid-cols-[auto_auto] items-baseline gap-y-1 pr-3 text-right @min-[640px]:pr-12">
          <TotalRow label="Netto" amount={totals.net} />
          {totals.taxes.map((tax) => (
            <TotalRow
              key={tax.rate}
              label={`USt. ${tax.rate} %`}
              amount={tax.amount}
            />
          ))}
          <TotalRow label="Summe brutto" amount={totals.gross} strong />
        </dl>
      </div>
    </div>
  );
}

function TotalRow({
  label,
  amount,
  strong,
}: {
  label: string;
  amount: number;
  strong?: boolean;
}) {
  // Ohne Spaltenabstand und gleich hoch, damit die Linie durchläuft.
  const edge = strong
    ? "flex items-center justify-end self-stretch border-t border-foreground pt-1 font-bold!"
    : "";
  return (
    <>
      <dt className={`pr-6 ${strong ? edge : "text-muted-foreground"}`}>
        {label}
      </dt>
      <dd className={`knglmrt-num m-0 ${edge}`}>{formatEuro(amount)}</dd>
    </>
  );
}

function TaxHint() {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    return () => window.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  return (
    <span ref={containerRef} className="relative inline-flex">
      <Button
        kind="ghost"
        size="chip"
        iconOnly
        icon={faCircleInfo}
        className="h-4! w-4! text-muted-foreground"
        aria-label="Hinweis zu den Steuersätzen"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onBlur={() => setOpen(false)}
      />
      {open ? (
        <span
          role="tooltip"
          className="absolute right-0 top-full z-20 mt-1 w-72 border border-primary bg-popover px-3 py-2 text-[length:var(--ui-size-body)] font-normal normal-case leading-[var(--ui-line-body)] tracking-normal text-popover-foreground"
        >
          19 % für reguläre Leistungen und Verkäufe, 7 % nur für begünstigte
          Leistungen, 0 % für steuerfreie Positionen.
        </span>
      ) : null}
    </span>
  );
}
