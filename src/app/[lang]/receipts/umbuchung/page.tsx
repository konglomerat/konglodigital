"use client";

// Umbuchung zwischen zwei Kostenstellen: eine Ausgabe beim Sender und eine
// Einnahme beim Empfänger. Der Umbuchungsbeleg entsteht dabei von selbst und
// hängt an beiden Buchungen.
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import {
  faFolderOpen,
  faMoneyBillTransfer,
} from "@fortawesome/free-solid-svg-icons";

import Button from "@/components/knglmrt/Button";
import Field from "@/components/knglmrt/Field";
import FormSection from "@/components/knglmrt/FormSection";
import NativeSelect from "@/components/knglmrt/NativeSelect";
import Textarea from "@/components/knglmrt/Textarea";
import {
  TRANSFER_CREDITOR_ACCOUNT,
  TRANSFER_DEBTOR_ACCOUNT,
  TRANSFER_SETTLEMENT_ACCOUNT,
} from "@/lib/campai-receipts/transfer";
import {
  euroAmountPattern,
  euroAmountValidationMessage,
} from "@/lib/euro-input";

import BookingPageShell from "../../components/ui/BookingPageShell";
import InternalNoteSection from "../../components/ui/InternalNoteSection";
import ReceiptsPageHeader from "../create/header";
import ReceiptTagField from "../ReceiptTagField";
import {
  associationName,
  bytesToBase64,
  createReceiptPdf,
  UMBUCHUNG_PDF,
} from "../receipt-pdf";

type CostCenterOption = { value: string; label: string };

type FormValues = {
  amountEuro: string;
  transactionDate: string;
  senderArea: string;
  receiverArea: string;
  occasion: string;
  basis: string;
  notes: string;
};

type BookingResponse = { id?: string | null; uploadWarning?: string };

const REASON = "Umbuchung";
const SETTLEMENT_LABEL = `Verrechnungskonto ${TRANSFER_SETTLEMENT_ACCOUNT}`;

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error ?? "Die Anfrage ist fehlgeschlagen.");
  }
  return data;
}

const postReceipt = (
  direction: "expense" | "revenue",
  payload: Record<string, unknown>,
) =>
  fetchJson<BookingResponse>(`/api/campai/receipts/${direction}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

/** Campai will zu den Umbuchungskonten auch den Namen. */
async function loadTransferAccountNames() {
  const [{ creditor }, { debtor }] = await Promise.all([
    fetchJson<{ creditor?: { name?: string | null } | null }>(
      `/api/campai/creditors?account=${TRANSFER_CREDITOR_ACCOUNT}`,
    ),
    fetchJson<{ debtor?: { name?: string | null } | null }>(
      `/api/campai/debtors?account=${TRANSFER_DEBTOR_ACCOUNT}`,
    ),
  ]);

  const creditorName = creditor?.name?.trim();
  const debtorName = debtor?.name?.trim();
  if (!creditorName) {
    throw new Error(
      `Kreditor ${TRANSFER_CREDITOR_ACCOUNT} konnte nicht aus Campai geladen werden.`,
    );
  }
  if (!debtorName) {
    throw new Error(
      `Debitor ${TRANSFER_DEBTOR_ACCOUNT} konnte nicht aus Campai geladen werden.`,
    );
  }
  return { creditorName, debtorName };
}

export default function UmbuchungPage() {
  const {
    register,
    handleSubmit,
    getValues,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    mode: "onChange",
    defaultValues: {
      amountEuro: "",
      transactionDate: "",
      senderArea: "",
      receiverArea: "",
      occasion: "",
      basis: "",
      notes: "",
    },
  });

  // Alle Kostenstellen, auch die fremder Bereiche.
  const [costCenters, setCostCenters] = useState<CostCenterOption[]>([]);
  const [costCentersLoading, setCostCentersLoading] = useState(true);
  const [costCentersError, setCostCentersError] = useState<string | null>(null);
  // Optionale Tags; „Umbuchung“ und „API“ setzt die App selbst davor.
  const [tags, setTags] = useState<string[]>([]);
  const [result, setResult] = useState<{
    successMessage?: string;
    warning?: string;
    error?: string;
  } | null>(null);

  useEffect(() => {
    let active = true;

    fetchJson<{ costCenters?: CostCenterOption[] }>(
      "/api/campai/cost-centers?forTransfer=1",
    )
      .then((data) => {
        if (active) setCostCenters(data.costCenters ?? []);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setCostCentersError(
          error instanceof Error
            ? error.message
            : "Kostenstellen konnten nicht geladen werden.",
        );
      })
      .finally(() => {
        if (active) setCostCentersLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const labelOf = (value: string) =>
    costCenters.find((option) => option.value === value)?.label ?? value;

  const book = async (values: FormValues) => {
    const senderLabel = labelOf(values.senderArea);
    const receiverLabel = labelOf(values.receiverArea);
    const { creditorName, debtorName } = await loadTransferAccountNames();

    const { fileName, bytes } = await createReceiptPdf(
      {
        reason: REASON,
        occasion: values.occasion,
        documentReference: values.basis,
        transactionDate: values.transactionDate,
        transferAmount: values.amountEuro,
        senderName: associationName,
        senderArea: senderLabel,
        receiverName: associationName,
        receiverArea: receiverLabel,
      },
      UMBUCHUNG_PDF,
    );

    const shared = {
      reason: REASON,
      tags: [REASON, ...tags],
      occasion: values.occasion,
      description: values.occasion,
      positionDescription: `Umbuchung von Kst. ${senderLabel} zu Kst. ${receiverLabel}`,
      internalNote: values.notes.trim() || undefined,
      transactionDate: values.transactionDate,
      transferAmount: values.amountEuro,
      positionAccount: TRANSFER_SETTLEMENT_ACCOUNT,
      receiptFileBase64: bytesToBase64(bytes),
      receiptFileName: fileName,
      receiptFileContentType: "application/pdf",
    };

    const expense = await postReceipt("expense", {
      ...shared,
      senderName: associationName,
      receiverName: SETTLEMENT_LABEL,
      counterpartyAccount: TRANSFER_CREDITOR_ACCOUNT,
      counterpartyName: creditorName,
      costCenter2: values.senderArea,
      transferCostCenter2: values.receiverArea,
    });

    let revenue: BookingResponse;
    try {
      revenue = await postReceipt("revenue", {
        ...shared,
        senderName: SETTLEMENT_LABEL,
        receiverName: associationName,
        counterpartyAccount: TRANSFER_DEBTOR_ACCOUNT,
        counterpartyName: debtorName,
        costCenter2: values.receiverArea,
        transferCostCenter2: values.senderArea,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      throw new Error(
        `Die Ausgabe (${expense.id ?? "ohne ID"}) ist gebucht, die Einnahme nicht. Bitte nicht noch einmal absenden, sonst wird die Ausgabe doppelt gebucht. ${message}`.trim(),
      );
    }

    return { expense, revenue };
  };

  const onSubmit = async (values: FormValues) => {
    setResult(null);
    try {
      const { expense, revenue } = await book(values);
      setResult({
        successMessage: `Ausgabe ${expense.id ?? "ohne ID"}, Einnahme ${revenue.id ?? "ohne ID"}`,
        warning:
          [expense.uploadWarning, revenue.uploadWarning]
            .filter(Boolean)
            .join(" ") || undefined,
      });
      // Leeren, damit ein zweiter Klick nicht doppelt bucht.
      reset();
      setTags([]);
    } catch (error) {
      setResult({
        error:
          error instanceof Error
            ? error.message
            : "Speichern in Campai fehlgeschlagen.",
      });
    }
  };

  const costCenterOptions = (
    <>
      <option value="">
        {costCentersLoading ? "Wird geladen…" : "Bitte auswählen…"}
      </option>
      {costCenters.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </>
  );

  return (
    <BookingPageShell>
      <ReceiptsPageHeader
        title="Umbuchung"
        description="Geld zwischen Werkbereichen und Projekten umbuchen. Der Beleg wird automatisch erstellt."
        helperText="Pflichtfelder sind mit * markiert."
      />

      {costCentersError ? (
        <div className="rounded-lg border border-warning-border bg-warning-soft px-4 py-3 text-sm text-foreground">
          {costCentersError}
        </div>
      ) : null}

      <form className="space-y-6" onSubmit={handleSubmit(onSubmit)}>
        <FormSection title="Buchung" icon={faMoneyBillTransfer}>
          <div className="grid gap-4 md:grid-cols-2">
            <NativeSelect
              label="Von"
              required
              error={errors.senderArea?.message}
              disabled={costCentersLoading}
              {...register("senderArea", {
                required: "Bitte auswählen, woher das Geld kommt.",
                deps: "receiverArea",
              })}
            >
              {costCenterOptions}
            </NativeSelect>
            <NativeSelect
              label="An"
              required
              error={errors.receiverArea?.message}
              disabled={costCentersLoading}
              {...register("receiverArea", {
                required: "Bitte auswählen, wohin das Geld geht.",
                validate: (value) =>
                  value !== getValues("senderArea") ||
                  "Sender und Empfänger müssen sich unterscheiden.",
              })}
            >
              {costCenterOptions}
            </NativeSelect>
            <Field
              label="Betrag (€)"
              required
              error={errors.amountEuro?.message}
              placeholder="z. B. 95,00"
              inputMode="decimal"
              {...register("amountEuro", {
                required: "Bitte einen Betrag eintragen.",
                pattern: {
                  value: euroAmountPattern,
                  message: euroAmountValidationMessage,
                },
              })}
            />
            <Field
              label="Datum"
              required
              error={errors.transactionDate?.message}
              type="date"
              {...register("transactionDate", {
                required: "Bitte ein Datum eintragen.",
              })}
            />
          </div>
        </FormSection>

        <FormSection title="Begründung" icon={faFolderOpen}>
          <div className="space-y-4">
            <Field
              label="Anlass"
              required
              error={errors.occasion?.message}
              placeholder="z. B. 10 % Overhead an die Basis"
              {...register("occasion", {
                validate: (value) =>
                  value.trim().length > 0 || "Bitte einen Anlass eintragen.",
              })}
            />
            <Textarea
              label="Berechnung oder Grundlage"
              hint="Wie kommt der Betrag zustande? Gibt es dazu einen Beschluss oder Vertrag?"
              rows={3}
              placeholder="z. B. 10 % von 5.000 € Fördermitteln, Beschluss vom …"
              {...register("basis")}
            />
            <ReceiptTagField
              value={tags}
              onChange={setTags}
              reservedCount={2}
            />
          </div>
        </FormSection>

        <InternalNoteSection textareaProps={register("notes")} />

        {result?.successMessage ? (
          <div className="rounded-lg border border-success-border bg-success-soft px-4 py-3 text-sm text-foreground">
            <p className="font-medium">Umbuchung gespeichert!</p>
            <p>{result.successMessage}</p>
            {result.warning ? <p className="mt-1">{result.warning}</p> : null}
          </div>
        ) : null}

        {result?.error ? (
          <div className="rounded-lg border border-destructive-border bg-destructive-soft px-4 py-3 text-sm text-destructive">
            {result.error}
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-3">
          <Button type="button" kind="secondary" size="large" href="/receipts">
            Abbrechen
          </Button>
          <Button
            type="submit"
            kind="primary"
            size="large"
            disabled={isSubmitting}
          >
            {isSubmitting ? "Wird gebucht…" : "Umbuchen"}
          </Button>
        </div>
      </form>
    </BookingPageShell>
  );
}
