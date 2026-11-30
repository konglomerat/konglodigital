"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useForm, useWatch } from "react-hook-form";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowTrendDown,
  faArrowTrendUp,
  faCheck,
  faFileArrowDown,
  faFolderOpen,
  faMoneyBillTransfer,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";

import Button from "@/components/knglmrt/Button";
import { SegmentedControl } from "@/components/knglmrt/SegmentedControl";
import BookingPageShell from "../../components/ui/BookingPageShell";
import CreditorCreatePanel from "../../components/ui/creditor-create-panel";
import DebtorCreatePanel from "../../components/ui/debtor-create-panel";
import SelectedDebtorBadge from "../../components/ui/selected-debtor-badge";
import InternalNoteSection from "../../components/ui/InternalNoteSection";
import { AutocompleteInput } from "../../components/ui/autocomplete-input";
import Field from "@/components/knglmrt/Field";
import FieldShell from "@/components/knglmrt/FieldShell";
import FormSection from "@/components/knglmrt/FormSection";
import NativeSelect from "@/components/knglmrt/NativeSelect";
import Notice from "@/components/knglmrt/Notice";
import Textarea from "@/components/knglmrt/Textarea";
import ReceiptsPageHeader from "../create/header";
import ReceiptTagField from "../ReceiptTagField";
import {
  associationName,
  bytesToBase64,
  createReceiptPdf,
  downloadPdf,
  EIGENBELEG_PDF,
  type ReceiptValues,
} from "../receipt-pdf";
import {
  euroAmountPattern,
  euroAmountValidationMessage,
} from "@/lib/euro-input";

const reasonOptions = [
  "Mitgliedsbeitrag",
  "Ehrenamtspauschale",
  "Eingang Fördermittel",
  "Mietkosten Raum",
  "Nebenkosten Raum",
  "Einzahlung von Kasse",
  "Barabhebung",
  "Lohnzahlungen",
  "Krankenkassenbeitrag",
  "Sonstiges",
] as const;

type ReasonOption = (typeof reasonOptions)[number];

type BookingType = "ausgabe" | "einnahme";
type AssociationAccount =
  "K0004 B" | "K0104 A" | "BAR" | "PAYPAL" | "Kreditkarte";
type CostCenterOption = {
  value: string;
  label: string;
};

type FormValues = {
  reason: ReasonOption | "";
  reasonOther?: string;
  occasion: string;
  documentReference?: string;
  transactionDate: string;
  bookingType: BookingType;
  amountEuro: string;
  counterpartyName: string;
  counterpartyAccount?: string;
  associationArea?: string;
  associationAccount: AssociationAccount;
  invoiceStatus: "offen" | "bezahlt";
  notes?: string;
};

const associationAccountOptions: Array<{
  value: AssociationAccount;
  label: string;
}> = [
  { value: "K0004 B", label: "K0004 B" },
  { value: "K0104 A", label: "K0104 A" },
  { value: "BAR", label: "BAR" },
  { value: "PAYPAL", label: "PAYPAL" },
  { value: "Kreditkarte", label: "Kreditkarte" },
];

const fieldLabels: Record<keyof FormValues, string> = {
  reason: "Grund des Eigenbelegs",
  reasonOther: "Sonstiger Grund",
  occasion: "Anlass",
  documentReference: "Verweis auf Dokument",
  transactionDate: "Datum der Transaktion",
  bookingType: "Buchungsart",
  amountEuro: "Betrag",
  counterpartyName: "Kreditor/Debitor",
  counterpartyAccount: "Kreditor/Debitor",
  associationArea: "Werkbereich/Projekt",
  associationAccount: "Konto/Kasse",
  invoiceStatus: "Status",
  notes: "Interne Notiz",
};

const testFormData: FormValues = {
  reason: "Mietkosten Raum",
  reasonOther: "",
  occasion: "Raummiete für den Vereinsabend im März.",
  documentReference: "Mietvertrag Veranstaltungsraum 03/2026",
  transactionDate: "2026-02-26",
  bookingType: "ausgabe",
  amountEuro: "350,00",
  counterpartyName: "Hausverwaltung Süd",
  counterpartyAccount: "47001",
  associationArea: "50",
  associationAccount: "K0104 A",
  invoiceStatus: "bezahlt",
  notes: "Testdatensatz für interne Formularprüfung.",
};

async function fetchJson<T>(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const data = (await response.json()) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(data.error ?? "Request failed");
  }
  return data;
}

function counterpartyEntityLabelFor(bookingType: BookingType) {
  return bookingType === "einnahme" ? "Debitor" : "Kreditor";
}

async function buildAttachmentForCampai(params: {
  generatedPdfBytes: Uint8Array;
  generatedPdfFileName: string;
}) {
  const { generatedPdfBytes, generatedPdfFileName } = params;

  return {
    bytes: generatedPdfBytes,
    fileName: generatedPdfFileName,
    contentType: "application/pdf",
    warning: undefined as string | undefined,
  };
}

function buildReceiptValues(
  values: FormValues,
  associationAreaLabel?: string,
): ReceiptValues {
  const baseValues = {
    reason: values.reason,
    reasonOther: values.reasonOther,
    occasion: values.occasion,
    documentReference: values.documentReference,
    transactionDate: values.transactionDate,
    invoiceStatus: values.invoiceStatus,
    notes: values.notes,
  };

  if (values.bookingType === "ausgabe") {
    return {
      ...baseValues,
      income: undefined,
      expense: values.amountEuro,
      transferAmount: undefined,
      senderName: associationName,
      senderAdditional: undefined,
      senderAccount: values.associationAccount,
      senderArea: associationAreaLabel,
      senderShowcase: undefined,
      senderSplit: undefined,
      receiverName: values.counterpartyName,
      receiverAdditional: undefined,
      receiverAccount: values.counterpartyAccount,
      receiverArea: undefined,
      receiverShowcase: undefined,
      receiverSplit: undefined,
    };
  }

  return {
    ...baseValues,
    income: values.amountEuro,
    expense: undefined,
    transferAmount: undefined,
    senderName: values.counterpartyName,
    senderAdditional: undefined,
    senderAccount: values.counterpartyAccount,
    senderArea: undefined,
    senderShowcase: undefined,
    senderSplit: undefined,
    receiverName: associationName,
    receiverAdditional: undefined,
    receiverAccount: values.associationAccount,
    receiverArea: associationAreaLabel,
    receiverShowcase: undefined,
    receiverSplit: undefined,
  };
}

export default function EigenbelegPage() {
  const {
    register,
    handleSubmit,
    control,
    clearErrors,
    getValues,
    reset,
    setError,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    mode: "onChange",
    defaultValues: {
      reason: "",
      bookingType: "ausgabe",
      associationAccount: "K0104 A",
      invoiceStatus: "offen",
    },
  });
  const [submittedAt, setSubmittedAt] = useState<string | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadedAt, setDownloadedAt] = useState<string | null>(null);
  const [costCenters, setCostCenters] = useState<CostCenterOption[]>([]);
  const [costCentersLoading, setCostCentersLoading] = useState(true);
  const [costCentersError, setCostCentersError] = useState<string | null>(null);
  const [storeResult, setStoreResult] = useState<{
    successMessage?: string;
    error?: string;
    warning?: string;
  } | null>(null);
  const [showCreateCreditorPanel, setShowCreateCreditorPanel] = useState(false);
  const [showCreateDebtorPanel, setShowCreateDebtorPanel] = useState(false);
  const [showUpdateDebtorPanel, setShowUpdateDebtorPanel] = useState(false);
  const [debtorError, setDebtorError] = useState<string | null>(null);
  // Optionale Tags; Grund und „API“ setzt die App selbst davor.
  const [tags, setTags] = useState<string[]>([]);

  const selectedReason = useWatch({ control, name: "reason" });
  const selectedBookingType = useWatch({ control, name: "bookingType" });
  const selectedInvoiceStatus = useWatch({ control, name: "invoiceStatus" });
  const counterpartyName = useWatch({ control, name: "counterpartyName" });
  const counterpartyAccount = useWatch({
    control,
    name: "counterpartyAccount",
  });
  const selectedAssociationArea = useWatch({
    control,
    name: "associationArea",
  });
  const selectedAssociationAreaLabel = useMemo(() => {
    if (!selectedAssociationArea) {
      return undefined;
    }

    return (
      costCenters.find((item) => item.value === selectedAssociationArea)
        ?.label ?? selectedAssociationArea
    );
  }, [costCenters, selectedAssociationArea]);
  const errorFields = (Object.keys(errors) as Array<keyof FormValues>).map(
    (name) =>
      name === "counterpartyName" || name === "counterpartyAccount"
        ? counterpartyEntityLabelFor(selectedBookingType)
        : fieldLabels[name],
  );
  const errorCount = errorFields.length;
  const isExpenseFlow = selectedBookingType === "ausgabe";
  const counterpartyEntityLabel = isExpenseFlow ? "Kreditor" : "Debitor";
  const counterpartyFieldLabel = isExpenseFlow ? "Empfänger" : "Sender";
  const associationFieldLabel = isExpenseFlow ? "Sender" : "Empfänger";
  const counterpartyApiPath = isExpenseFlow
    ? "/api/campai/creditors"
    : "/api/campai/debtors";
  const activeCounterpartyError = isExpenseFlow ? null : debtorError;
  const senderDisplayValue = isExpenseFlow
    ? associationName
    : (counterpartyName ?? "");
  const receiverDisplayValue = isExpenseFlow
    ? (counterpartyName ?? "")
    : associationName;
  const statusNoteLine = `Status: ${selectedInvoiceStatus === "bezahlt" ? "bezahlt" : "offen"}`;

  useEffect(() => {
    setValue("counterpartyAccount", "");
    setShowCreateCreditorPanel(false);
    setShowCreateDebtorPanel(false);
    setShowUpdateDebtorPanel(false);
    setDebtorError(null);
  }, [selectedBookingType, setValue]);

  const resetCounterparty = () => {
    setValue("counterpartyName", "", {
      shouldDirty: true,
      shouldValidate: true,
    });
    setValue("counterpartyAccount", "", {
      shouldDirty: true,
    });
    setShowCreateCreditorPanel(false);
    setShowCreateDebtorPanel(false);
    setShowUpdateDebtorPanel(false);
    setDebtorError(null);
  };

  const handleCounterpartySelect = (suggestion: {
    account: number;
    name: string;
  }) => {
    setValue("counterpartyName", suggestion.name, {
      shouldDirty: true,
      shouldValidate: true,
    });
    setValue("counterpartyAccount", String(suggestion.account), {
      shouldDirty: true,
    });
    setShowCreateCreditorPanel(false);
    setShowCreateDebtorPanel(false);
    setShowUpdateDebtorPanel(false);
    setDebtorError(null);
  };

  const handleCreateCreditor = (name: string) => {
    setValue("counterpartyName", name, {
      shouldDirty: true,
      shouldValidate: true,
    });
    setValue("counterpartyAccount", "", {
      shouldDirty: true,
    });
    setShowCreateCreditorPanel(true);
    setShowCreateDebtorPanel(false);
    setShowUpdateDebtorPanel(false);
  };

  const handleCreateDebtor = (name: string) => {
    setValue("counterpartyName", name, {
      shouldDirty: true,
      shouldValidate: true,
    });
    setValue("counterpartyAccount", "", {
      shouldDirty: true,
    });
    setShowCreateDebtorPanel(true);
    setShowCreateCreditorPanel(false);
    setShowUpdateDebtorPanel(false);
    setDebtorError(null);
  };

  useEffect(() => {
    let active = true;

    const loadCostCenters = async () => {
      try {
        setCostCentersLoading(true);
        const response = await fetchJson<{ costCenters: CostCenterOption[] }>(
          "/api/campai/cost-centers",
        );

        if (!active) {
          return;
        }

        setCostCenters(response.costCenters ?? []);
        setCostCentersError(null);
      } catch (error) {
        if (!active) {
          return;
        }
        setCostCentersError(
          error instanceof Error
            ? error.message
            : "Kostenstellen konnten nicht geladen werden.",
        );
      } finally {
        if (active) {
          setCostCentersLoading(false);
        }
      }
    };

    void loadCostCenters();

    return () => {
      active = false;
    };
  }, []);

  // Erst vorauswählen, wenn die Optionen im DOM stehen.
  useEffect(() => {
    const defaultArea = costCenters[0]?.value;
    if (defaultArea && !getValues("associationArea")) {
      setValue("associationArea", defaultArea);
    }
  }, [costCenters, getValues, setValue]);

  const validateReasonOther = (values: FormValues) => {
    if (values.reason === "Sonstiges" && !values.reasonOther?.trim()) {
      setError("reasonOther", {
        type: "required",
        message: "Bitte den Grund für Sonstiges eintragen.",
      });
      return false;
    }

    clearErrors("reasonOther");
    return true;
  };

  const generatePdf = async (values: FormValues) => {
    const internalNote = [values.notes?.trim(), statusNoteLine]
      .filter(Boolean)
      .join("\n");
    // Die Status-Zeile druckt das PDF selbst aus — daher hier nur die Notiz,
    // die Status-Zeile steckt nur in der internen Notiz für Campai.
    const receiptValues = buildReceiptValues(
      values,
      selectedAssociationAreaLabel,
    );
    const { fileName, bytes } = await createReceiptPdf(
      receiptValues,
      EIGENBELEG_PDF,
    );
    return { internalNote, receiptValues, fileName, bytes };
  };

  // Nur den Eigenbeleg als PDF erzeugen, ohne Buchung in Campai — z. B. wenn
  // ein Beleg verloren ging und nur der Ersatzbeleg gebraucht wird. Ein
  // Kreditor/Debitor muss dafür nicht aus Campai ausgewählt sein.
  const onDownloadOnly = async (values: FormValues) => {
    setStoreResult(null);
    setSubmittedAt(null);
    setDownloadedAt(null);

    if (!validateReasonOther(values)) {
      return;
    }

    clearErrors("counterpartyName");
    setDownloadingPdf(true);
    try {
      const { fileName, bytes } = await generatePdf(values);
      downloadPdf(bytes, fileName);
      setDownloadedAt(new Date().toLocaleString("de-DE"));
    } catch (error) {
      setStoreResult({
        error:
          error instanceof Error
            ? error.message
            : "PDF konnte nicht erstellt werden.",
      });
    } finally {
      setDownloadingPdf(false);
    }
  };

  const onSubmit = async (values: FormValues) => {
    setStoreResult(null);
    setSubmittedAt(null);
    setDownloadedAt(null);

    if (!validateReasonOther(values)) {
      return;
    }

    if (!values.counterpartyAccount?.trim()) {
      setError("counterpartyName", {
        type: "required",
        message: `Bitte einen ${counterpartyEntityLabel} aus der Liste auswählen.`,
      });
      return;
    }

    clearErrors("counterpartyName");
    const {
      internalNote,
      receiptValues,
      fileName: generatedPdfFileName,
      bytes: generatedPdfBytes,
    } = await generatePdf(values);

    const attachment = await buildAttachmentForCampai({
      generatedPdfBytes,
      generatedPdfFileName,
    });

    const receiptFileBase64 = bytesToBase64(attachment.bytes);
    const receiptFileName = attachment.fileName;
    const receiptFileContentType = attachment.contentType;

    const sendReceipt = async (
      endpoint: "expense" | "revenue",
      payload: Record<string, unknown>,
    ) => {
      const response = await fetch(`/api/campai/receipts/${endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...payload,
          reason: values.reason,
          tags: [
            values.reason === "Sonstiges"
              ? values.reasonOther?.trim() || values.reason
              : values.reason,
            ...tags,
          ],
          occasion: receiptValues.occasion,
          internalNote,
          transactionDate: receiptValues.transactionDate,
          invoiceStatus: values.invoiceStatus,
          receiptFileBase64,
          receiptFileName,
          receiptFileContentType,
        }),
      });

      if (!response.ok) {
        const errorPayload = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          errorPayload.error ?? "Speichern in Campai fehlgeschlagen.",
        );
      }

      return (await response.json().catch(() => ({}))) as {
        id?: string | null;
        uploadWarning?: string;
      };
    };

    try {
      const storeResponse = await sendReceipt(
        values.bookingType === "einnahme" ? "revenue" : "expense",
        {
          income: receiptValues.income,
          expense: receiptValues.expense,
          transferAmount: receiptValues.transferAmount,
          senderName: receiptValues.senderName,
          receiverName: receiptValues.receiverName,
          counterpartyAccount: values.counterpartyAccount,
          counterpartyName: values.counterpartyName,
          costCenter2: values.associationArea,
        },
      );

      const warning = [attachment.warning, storeResponse.uploadWarning]
        .filter(Boolean)
        .join(" ")
        .trim();

      setStoreResult({
        successMessage: `In Campai gespeichert: ${storeResponse.id ?? "ohne ID"}`,
        warning: warning || undefined,
      });
    } catch (error) {
      setStoreResult({
        error:
          error instanceof Error
            ? error.message
            : "Speichern in Campai fehlgeschlagen.",
      });
    }

    setSubmittedAt(new Date().toLocaleString("de-DE"));
  };

  return (
    <BookingPageShell>
      <ReceiptsPageHeader
        title="Generator Eigenbeleg"
        description="Ein Eigenbeleg ist ein Ersatz für eine Rechnung beziehungsweise Quittung. Er wird genutzt, wenn kein Beleg vorhanden ist oder ein Beleg verloren ging und die Ausgabe betrieblich beziehungsweise beruflich notwendig war."
        helperText="Pflichtfelder sind mit * markiert."
      />

      <Notice tone="gelb" title="Zwischen Werkbereichen umbuchen?">
        Dafür gibt es die{" "}
        <Link
          href="/receipts/umbuchung"
          className="font-bold underline underline-offset-4 hover:text-primary"
        >
          Umbuchung
        </Link>
        .
      </Notice>

      <form className="space-y-6" onSubmit={handleSubmit(onSubmit)}>
        {errorCount > 0 ? (
          <div className="rounded-lg border border-destructive-border bg-destructive-soft px-4 py-3 text-sm text-destructive">
            Bitte korrigiere {errorCount} Feld{errorCount === 1 ? "" : "er"} vor
            dem Speichern: {errorFields.join(", ")}.
          </div>
        ) : null}

        <FormSection
          title="1. Typ des Eigenbelegs"
          icon={faFolderOpen}
          description="Wähle zuerst den Grund für den Eigenbeleg."
        >
          <div className="space-y-5">
            <NativeSelect
              label="Grund des Eigenbelegs"
              required
              error={errors.reason?.message}
              {...register("reason", {
                required: "Bitte einen Grund auswählen.",
              })}
            >
              <option value="">Bitte auswählen…</option>
              {reasonOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </NativeSelect>

            {selectedReason === "Sonstiges" ? (
              <Field
                label="Sonstiger Grund"
                required
                error={errors.reasonOther?.message}
                placeholder="Bitte Grund ergänzen"
                {...register("reasonOther")}
              />
            ) : null}
          </div>
        </FormSection>

        <FormSection title="2. Belegangaben" icon={faFolderOpen}>
          <div className="space-y-5">
            <div className="grid gap-4 md:grid-cols-2">
              <Textarea
                label="Anlass"
                required
                error={errors.occasion?.message}
                placeholder="Bitte nenne kurz den Hintergrund/Kontext der Erstellung des Eigenbelegs"
                {...register("occasion", {
                  required: "Anlass ist erforderlich.",
                })}
              />

              <Textarea
                label="Verweis auf Dokument"
                hint="Gibt es einen Vertrag oder anderes Dokument, in dem die Transaktion geregelt ist?"
                error={errors.documentReference?.message}
                placeholder="Optionaler Verweis"
                {...register("documentReference")}
              />
            </div>

            <Field
              label="Datum der Transaktion"
              required
              hint="Wann fand die Transaktion statt?"
              error={errors.transactionDate?.message}
              type="date"
              {...register("transactionDate", {
                required: "Das Transaktionsdatum ist erforderlich.",
              })}
            />
          </div>
        </FormSection>

        <FormSection
          title="3. Buchung"
          icon={faMoneyBillTransfer}
          description="Bei Ausgaben ist der Verein der Sender, bei Einnahmen der Empfänger."
        >
          <div className="space-y-5">
            <input
              type="hidden"
              autoComplete="off"
              {...register("bookingType")}
            />
            <input
              type="hidden"
              autoComplete="off"
              {...register("counterpartyName", {
                validate: (value) =>
                  (typeof value === "string" && value.trim().length > 0) ||
                  `${counterpartyEntityLabel} ist erforderlich.`,
              })}
            />
            <input
              type="hidden"
              autoComplete="off"
              {...register("counterpartyAccount")}
            />

            <SegmentedControl
              value={selectedBookingType}
              size="small"
              onChange={(next) => setValue("bookingType", next)}
              options={[
                {
                  value: "ausgabe",
                  label: (
                    <>
                      <FontAwesomeIcon
                        icon={faArrowTrendDown}
                        className="h-3.5 w-3.5"
                      />
                      Ausgabe
                    </>
                  ),
                },
                {
                  value: "einnahme",
                  label: (
                    <>
                      <FontAwesomeIcon
                        icon={faArrowTrendUp}
                        className="h-3.5 w-3.5"
                      />
                      Einnahme
                    </>
                  ),
                },
              ]}
            />

            <div className="space-y-5">
              <Field
                label={
                  isExpenseFlow ? "Ausgabe in Euro" : "Einnahme in Euro"
                }
                required
                hint={
                  isExpenseFlow
                    ? "Bitte den Ausgabenbetrag des Eigenbelegs eintragen."
                    : "Bitte den Einnahmenbetrag des Eigenbelegs eintragen."
                }
                error={errors.amountEuro?.message}
                placeholder={isExpenseFlow ? "z. B. 95,00" : "z. B. 30,00"}
                inputMode="decimal"
                {...register("amountEuro", {
                  required: "Bitte einen Betrag eintragen.",
                  pattern: {
                    value: euroAmountPattern,
                    message: euroAmountValidationMessage,
                  },
                })}
              />

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-4 rounded-lg border border-border bg-muted p-3 sm:p-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-foreground">
                      Sender
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {isExpenseFlow
                        ? "Von hier wird der Betrag ausgebucht."
                        : "Hier kommt der Betrag von außen in den Verein hinein."}
                    </p>
                  </div>

                  <FieldShell
                    as="div"
                    label="Name"
                    required={!isExpenseFlow}
                    error={
                      isExpenseFlow
                        ? undefined
                        : errors.counterpartyName?.message
                    }
                  >
                    {isExpenseFlow ? (
                      <Field value={senderDisplayValue} disabled readOnly />
                    ) : (
                      <AutocompleteInput
                        apiPath={counterpartyApiPath}
                        entityLabelSingular={counterpartyEntityLabel}
                        placeholder="Name eingeben…"
                        showCreateOption
                        value={counterpartyName ?? ""}
                        onChange={(event) => {
                          setValue("counterpartyName", event.target.value, {
                            shouldDirty: true,
                            shouldValidate: true,
                          });
                          setValue("counterpartyAccount", "", {
                            shouldDirty: true,
                          });
                          setDebtorError(null);
                          if (!event.target.value.trim()) {
                            setShowCreateDebtorPanel(false);
                          }
                        }}
                        onSelect={handleCounterpartySelect}
                        onCreateNew={handleCreateDebtor}
                      />
                    )}
                  </FieldShell>

                  {isExpenseFlow ? (
                    <>
                      <NativeSelect
                        label="Werkbereich/Projekt"
                        hint="Werkbereich des Vereins auswählen"
                        required
                        error={
                          errors.associationArea?.message ??
                          costCentersError ??
                          undefined
                        }
                        disabled={
                          costCentersLoading || costCenters.length === 0
                        }
                        {...register("associationArea", {
                          required: "Bitte eine Kostenstelle 2 auswählen.",
                        })}
                      >
                        {costCenters.length === 0 ? (
                          <option value="">
                            {costCentersLoading
                              ? "Kostenstellen werden geladen…"
                              : "Keine Kostenstellen verfügbar"}
                          </option>
                        ) : null}
                        {costCenters.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </NativeSelect>

                      <NativeSelect
                        label="Konto/Kasse"
                        required
                        error={errors.associationAccount?.message}
                        {...register("associationAccount", {
                          required: "Bitte ein Konto auswählen.",
                        })}
                      >
                        {associationAccountOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </NativeSelect>
                    </>
                  ) : null}
                </div>

                <div className="space-y-4 rounded-lg border border-border bg-muted p-3 sm:p-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-foreground">
                      Empfänger
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {isExpenseFlow
                        ? "Hier geht der Betrag nach außen aus dem Verein heraus."
                        : "Hier wird der Betrag im Verein eingebucht."}
                    </p>
                  </div>

                  <FieldShell
                    as="div"
                    label="Name"
                    required={isExpenseFlow}
                    error={
                      isExpenseFlow
                        ? errors.counterpartyName?.message
                        : undefined
                    }
                  >
                    {isExpenseFlow ? (
                      <AutocompleteInput
                        apiPath={counterpartyApiPath}
                        entityLabelSingular={counterpartyEntityLabel}
                        placeholder="Name eingeben…"
                        showCreateOption
                        value={counterpartyName ?? ""}
                        onChange={(event) => {
                          setValue("counterpartyName", event.target.value, {
                            shouldDirty: true,
                            shouldValidate: true,
                          });
                          setValue("counterpartyAccount", "", {
                            shouldDirty: true,
                          });
                          if (!event.target.value.trim()) {
                            setShowCreateCreditorPanel(false);
                          }
                        }}
                        onSelect={handleCounterpartySelect}
                        onCreateNew={handleCreateCreditor}
                      />
                    ) : (
                      <Field
                        value={receiverDisplayValue}
                        disabled
                        readOnly
                      />
                    )}
                  </FieldShell>

                  {!isExpenseFlow ? (
                    <>
                      <NativeSelect
                        label="Werkbereich/Projekt"
                        hint="Werkbereich des Vereins auswählen"
                        required
                        error={
                          errors.associationArea?.message ??
                          costCentersError ??
                          undefined
                        }
                        disabled={
                          costCentersLoading || costCenters.length === 0
                        }
                        {...register("associationArea", {
                          required: "Bitte eine Kostenstelle 2 auswählen.",
                        })}
                      >
                        {costCenters.length === 0 ? (
                          <option value="">
                            {costCentersLoading
                              ? "Kostenstellen werden geladen…"
                              : "Keine Kostenstellen verfügbar"}
                          </option>
                        ) : null}
                        {costCenters.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </NativeSelect>

                      <NativeSelect
                        label="Konto/Kasse"
                        required
                        error={errors.associationAccount?.message}
                        {...register("associationAccount", {
                          required: "Bitte ein Konto auswählen.",
                        })}
                      >
                        {associationAccountOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </NativeSelect>
                    </>
                  ) : null}
                </div>
              </div>
            </div>

            {counterpartyAccount && !isExpenseFlow ? (
              <SelectedDebtorBadge
                account={Number(counterpartyAccount)}
                entityLabel={counterpartyEntityLabel}
                fallbackName={counterpartyName ?? ""}
                onClear={resetCounterparty}
                onEdit={() =>
                  setShowUpdateDebtorPanel((current) => !current)
                }
              />
            ) : null}

            {counterpartyAccount && isExpenseFlow ? (
              <div className="flex items-center gap-2 rounded-lg border border-success-border bg-success-soft px-3 py-2 text-sm text-foreground">
                <FontAwesomeIcon icon={faCheck} className="h-4 w-4" />
                <span>
                  {counterpartyEntityLabel}{" "}
                  <strong>#{counterpartyAccount}</strong>
                  {counterpartyName ? ` (${counterpartyName})` : ""}{" "}
                  ausgewählt
                </span>
                <Button
                  kind="ghost"
                  size="chip"
                  iconOnly
                  icon={faXmark}
                  className="ml-auto"
                  aria-label="Auswahl entfernen"
                  onClick={resetCounterparty}
                />
              </div>
            ) : null}

            {showUpdateDebtorPanel &&
            counterpartyAccount &&
            !isExpenseFlow ? (
              <DebtorCreatePanel
                debtorAccount={Number(counterpartyAccount)}
                initialName={counterpartyName ?? ""}
                onCancel={() => setShowUpdateDebtorPanel(false)}
                onCreated={(result) => {
                  setValue("counterpartyName", result.name, {
                    shouldDirty: true,
                    shouldValidate: true,
                  });
                  setShowUpdateDebtorPanel(false);
                  setDebtorError(null);
                }}
              />
            ) : null}

            {activeCounterpartyError ? (
              <div className="rounded-lg border border-destructive-border bg-destructive-soft px-3 py-2 text-sm text-destructive">
                {activeCounterpartyError}
              </div>
            ) : null}

            {showCreateCreditorPanel &&
            !counterpartyAccount &&
            isExpenseFlow ? (
              <CreditorCreatePanel
                initialName={counterpartyName ?? ""}
                onCancel={() => setShowCreateCreditorPanel(false)}
                onCreated={(created) => {
                  handleCounterpartySelect({
                    account: created.account,
                    name: created.name,
                  });
                }}
              />
            ) : null}

            {showCreateDebtorPanel &&
            !counterpartyAccount &&
            !isExpenseFlow ? (
              <DebtorCreatePanel
                initialName={counterpartyName ?? ""}
                initialType="person"
                onCancel={() => setShowCreateDebtorPanel(false)}
                onCreated={(result) => {
                  handleCounterpartySelect({
                    account: result.account,
                    name: result.name,
                  });
                }}
              />
            ) : null}
          </div>
        </FormSection>

        <InternalNoteSection
          hint="Wird intern am Beleg in Campai hinterlegt und ist nur für Admins sichtbar. Die Status-Zeile wird automatisch vorangestellt."
          textareaProps={register("notes")}
        >
          <div className="mb-5 grid gap-4 md:grid-cols-2">
            <NativeSelect
              label="Status"
              required
              error={errors.invoiceStatus?.message}
              {...register("invoiceStatus", {
                required: "Bitte Status auswählen.",
              })}
            >
              <option value="offen">offen</option>
              <option value="bezahlt">bezahlt</option>
            </NativeSelect>
            <ReceiptTagField
              value={tags}
              onChange={setTags}
              reservedCount={2}
            />
          </div>
        </InternalNoteSection>

        <div className="flex flex-wrap items-center gap-3">
          <div className="mr-auto flex flex-wrap items-center gap-3">
            {submittedAt ? (
              <p className="text-sm text-foreground">
                Eigenbeleg erstellt: {submittedAt}
              </p>
            ) : null}
            {downloadedAt ? (
              <p className="text-sm text-foreground">
                PDF heruntergeladen (ohne Buchung in Campai): {downloadedAt}
              </p>
            ) : null}
            {storeResult?.successMessage ? (
              <p className="text-sm text-foreground">
                {storeResult.successMessage}
              </p>
            ) : null}
            {storeResult?.warning ? (
              <p className="text-sm text-foreground">{storeResult.warning}</p>
            ) : null}
            {storeResult?.error ? (
              <p className="text-sm text-destructive">{storeResult.error}</p>
            ) : null}
          </div>

          <div className="ml-auto flex items-center justify-end gap-3">
            <Button type="button" kind="secondary" size="large" href="/receipts">
              Abbrechen
            </Button>
            <Button
              type="button"
              kind="secondary"
              size="large"
              icon={faFileArrowDown}
              disabled={isSubmitting}
              loading={downloadingPdf}
              title="Erstellt nur das PDF, ohne Buchung in Campai"
              onClick={handleSubmit(onDownloadOnly)}
            >
              Nur PDF herunterladen
            </Button>
            <Button type="submit" kind="primary" size="large" disabled={isSubmitting}>
              {isSubmitting && !downloadingPdf
                ? "Wird erstellt…"
                : "Eigenbeleg erstellen"}
            </Button>
          </div>
        </div>
      </form>
    </BookingPageShell>
  );
}
