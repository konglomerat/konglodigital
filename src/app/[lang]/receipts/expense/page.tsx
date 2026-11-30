"use client";

import { useCallback, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowTrendDown,
  faCheck,
  faFolderOpen,
  faPlus,
  faUser,
} from "@fortawesome/free-solid-svg-icons";
import Link from "next/link";

import Button from "@/components/knglmrt/Button";
import BookingPageShell from "../../components/ui/BookingPageShell";
import CreditorCreatePanel from "../../components/ui/creditor-create-panel";
import SelectedCreditorBadge from "../../components/ui/selected-creditor-badge";
import InternalNoteSection from "../../components/ui/InternalNoteSection";
import ReceiptUploadSection from "../../components/ui/ReceiptUploadSection";
import ReceiptsPageHeader from "../create/header";
import ReceiptTagField from "../ReceiptTagField";
import {
  associationName,
  bytesToBase64,
  createReceiptNumber,
  createReceiptPdf,
  EIGENBELEG_PDF,
} from "../receipt-pdf";
import {
  AutocompleteInput,
  type Suggestion,
} from "../../components/ui/autocomplete-input";
import Field from "@/components/knglmrt/Field";
import FieldShell from "@/components/knglmrt/FieldShell";
import FormSection from "@/components/knglmrt/FormSection";
import NativeSelect from "@/components/knglmrt/NativeSelect";
import Notice from "@/components/knglmrt/Notice";
import { compactText } from "@/lib/campai-receipts/parsers";
import {
  euroAmountPattern,
  euroAmountValidationMessage,
} from "@/lib/euro-input";
import { buildReceiptFile } from "@/lib/merge-receipt-files";

type CostCenterOption = { value: string; label: string };

type FormValues = {
  beschreibung: string;
  belegdatum: string;
  belegnummer: string;
  betragEuro: string;
  costCenter2: string;
  kreditorName: string;
  notes: string;
};

// Steht als Begründung auf dem Eigenbeleg.
const EIGENBELEG_REASON = "Originalbeleg verloren";

export default function AusgabePage() {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormValues>({
    mode: "onChange",
    defaultValues: {
      beschreibung: "",
      belegdatum: "",
      belegnummer: "",
      betragEuro: "",
      costCenter2: "",
      kreditorName: "",
      notes: "",
    },
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [costCenters, setCostCenters] = useState<CostCenterOption[]>([]);
  const [costCentersLoading, setCostCentersLoading] = useState(true);
  const [costCentersError, setCostCentersError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    id?: string | null;
    uploadWarning?: string;
    error?: string;
  } | null>(null);

  // Creditor state
  const [creditorAccount, setCreditorAccount] = useState<number | null>(null);
  const [creditorName, setCreditorName] = useState("");
  const [showCreatePanel, setShowCreatePanel] = useState(false);
  const [showUpdatePanel, setShowUpdatePanel] = useState(false);

  // File state — multiple files get bundled into a single PDF
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);

  // Ohne Originalbeleg entsteht aus den Angaben ein Eigenbeleg als PDF.
  const [withoutReceipt, setWithoutReceipt] = useState(false);

  // Optionale Tags; „API“ setzt der Server selbst dazu.
  const [tags, setTags] = useState<string[]>([]);

  const handleCreditorSelect = useCallback((suggestion: Suggestion) => {
    setCreditorAccount(suggestion.account);
    setCreditorName(suggestion.name);
    setShowCreatePanel(false);
    setShowUpdatePanel(false);
  }, []);

  const handleCreateNew = useCallback((name: string) => {
    setCreditorAccount(null);
    setCreditorName(name);
    setShowCreatePanel(true);
    setShowUpdatePanel(false);
  }, []);

  const resetCreditor = useCallback(() => {
    setCreditorAccount(null);
    setCreditorName("");
    setShowCreatePanel(false);
    setShowUpdatePanel(false);
  }, []);

  useEffect(() => {
    let active = true;
    const loadCostCenters = async () => {
      try {
        const response = await fetch("/api/campai/cost-centers");
        const data = (await response.json()) as {
          costCenters?: CostCenterOption[];
          error?: string;
        };
        if (!active) return;
        if (!response.ok) {
          setCostCentersError(
            data.error ?? "Kostenstellen konnten nicht geladen werden.",
          );
          return;
        }
        setCostCenters(data.costCenters ?? []);
      } catch (error) {
        if (!active) return;
        setCostCentersError(
          error instanceof Error
            ? error.message
            : "Kostenstellen konnten nicht geladen werden.",
        );
      } finally {
        if (active) setCostCentersLoading(false);
      }
    };
    loadCostCenters();
    return () => {
      active = false;
    };
  }, []);

  const onSubmit = async (values: FormValues) => {
    if (!withoutReceipt && selectedFiles.length === 0) {
      setResult({ error: "Bitte einen Beleg hochladen." });
      return;
    }
    if (!creditorAccount) {
      setResult({ error: "Bitte einen Zahlungsempfänger auswählen." });
      return;
    }
    setIsSubmitting(true);
    setResult(null);
    try {
      // Wie der Server kürzen, damit PDF und Campai dieselbe Nummer tragen.
      const enteredNumber = compactText(values.belegnummer).slice(0, 30);
      const receiptNumber =
        enteredNumber ||
        (withoutReceipt
          ? createReceiptNumber(EIGENBELEG_PDF, values.belegdatum)
          : undefined);

      let fileData: {
        receiptFileBase64: string;
        receiptFileName: string;
        receiptFileContentType: string;
      } | null = null;
      if (withoutReceipt) {
        const { bytes, fileName } = await createReceiptPdf(
          {
            reason: EIGENBELEG_REASON,
            occasion: values.beschreibung,
            transactionDate: values.belegdatum,
            amount: values.betragEuro,
            receiptNumber,
            senderName: associationName,
            senderArea:
              costCenters.find((cc) => cc.value === values.costCenter2)
                ?.label ?? values.costCenter2,
            receiverName: creditorName,
            receiverAccount: String(creditorAccount),
          },
          EIGENBELEG_PDF,
        );
        fileData = {
          receiptFileBase64: bytesToBase64(bytes),
          receiptFileName: fileName,
          receiptFileContentType: "application/pdf",
        };
      } else {
        const receiptFile = await buildReceiptFile(selectedFiles);
        if (receiptFile) {
          const bytes = new Uint8Array(await receiptFile.arrayBuffer());
          fileData = {
            receiptFileBase64: bytesToBase64(bytes),
            receiptFileName: receiptFile.name,
            receiptFileContentType:
              receiptFile.type || "application/octet-stream",
          };
        }
      }
      const response = await fetch("/api/campai/receipts/expense", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          description: values.beschreibung,
          transactionDate: values.belegdatum,
          receiptNumber,
          counterpartyAccount: creditorAccount,
          counterpartyName: creditorName,
          expense: values.betragEuro,
          costCenter2: values.costCenter2,
          internalNote: values.notes || undefined,
          tags,
          // Den Eigenbeleg gibt es nur hier — ohne ihn nicht buchen.
          requireReceiptFile: withoutReceipt,
          ...fileData,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        id?: string | null;
        uploadWarning?: string;
        error?: string;
        hint?: string;
      };
      if (!response.ok) {
        setResult({
          error: payload.hint
            ? `${payload.error ?? "Fehler"} — ${payload.hint}`
            : (payload.error ?? "Speichern fehlgeschlagen."),
        });
        return;
      }
      setResult({
        id: payload.id ?? null,
        uploadWarning: payload.uploadWarning,
      });
      reset();
      setCreditorAccount(null);
      setCreditorName("");
      setShowCreatePanel(false);
      setSelectedFiles([]);
      setWithoutReceipt(false);
      setTags([]);
    } catch (error) {
      setResult({
        error:
          error instanceof Error ? error.message : "Speichern fehlgeschlagen.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <BookingPageShell>
      <ReceiptsPageHeader
        title="Ausgabe erfassen"
        description="Einbuchung von Rechnungen und Belegen, die durch Ausgaben des Vereins oder einer seiner Projekte und Werkbereiche entstanden sind."
        helperText="Pflichtfelder sind mit * markiert."
      />

      {/* Mitglieder buchen ausgelegtes Geld oft hier statt als
          Rückerstattung — dann bekommen sie es nie zurück. */}
      <Notice tone="gelb" faceNumber={8} title="Schon aus eigener Tasche bezahlt?">
        Dann bitte als{" "}
        <Link
          href="/receipts/reimbursement"
          className="font-bold underline underline-offset-4 hover:text-primary"
        >Rückerstattung einreichen.</Link>{" "}
        Ansonsten wird es doppelt bezahlt :(
      </Notice>

      {costCentersError ? (
        <div className="rounded-lg border border-warning-border bg-warning-soft px-4 py-3 text-sm text-foreground">
          {costCentersError}
        </div>
      ) : null}

      <form className="space-y-6" onSubmit={handleSubmit(onSubmit)}>
        {/* 1. Beleg hochladen */}
        <ReceiptUploadSection
          files={selectedFiles}
          onFilesChange={setSelectedFiles}
          required
          withoutReceipt={{
            label: "Originalbeleg verloren/nicht vorhanden",
            checked: withoutReceipt,
            onChange: setWithoutReceipt,
            info: (
              // Der Ton „blau“ ist im Theme grün, daher die Fläche direkt setzen.
              <Notice
                tone="blau"
                title="Eigenbeleg statt Originalbeleg"
                className="bg-info-soft!"
              >
                <p>
                  Aus deinen Angaben wird automatisch ein Eigenbeleg als PDF
                  erstellt und an die Buchung in Campai angehängt. Der
                  Buchungstext steht dort als Anlass.
                </p>
                <p className="mt-3">
                  <strong>Bitte keinen Eigenbeleg erstellen für:</strong>{" "}
                  Fördermittel, Mieten und Nebenkosten, Barabhebungen und
                  Einzahlungen aus der Kasse, Löhne, Krankenkassen- und
                  Mitgliedsbeiträge oder Ehrenamtspauschalen. Dafür gibt es
                  andere Nachweise, z. B. Verträge, Bescheide oder Kontoauszüge.
                </p>
              </Notice>
            ),
          }}
        />

        {/* 2. Zahlungsempfänger */}
        <FormSection title="Zahlungsempfänger" icon={faUser}>
          <div className="space-y-4">
            <FieldShell
              as="div"
              label="Empfänger auswählen oder neu anlegen"
              required
              error={errors.kreditorName?.message}
            >
              <AutocompleteInput
                placeholder="Name oder Kontonummer eingeben…"
                showCreateOption
                onSelect={handleCreditorSelect}
                onCreateNew={handleCreateNew}
                {...register("kreditorName", {
                  required: "Bitte einen Zahlungsempfänger auswählen.",
                })}
              />
            </FieldShell>

            {creditorAccount ? (
              <SelectedCreditorBadge
                account={creditorAccount}
                entityLabel="Empfänger"
                fallbackName={creditorName}
                onClear={resetCreditor}
                onEdit={() => setShowUpdatePanel((current) => !current)}
              />
            ) : null}

            {showUpdatePanel && creditorAccount ? (
              <CreditorCreatePanel
                creditorAccount={creditorAccount}
                initialName={creditorName}
                onCancel={() => setShowUpdatePanel(false)}
                onCreated={(updated) => {
                  setCreditorName(updated.name);
                  setShowUpdatePanel(false);
                }}
              />
            ) : null}

            {showCreatePanel && !creditorAccount ? (
              <CreditorCreatePanel
                initialName={creditorName}
                title={`Neuen Empfänger anlegen: "${creditorName}"`}
                submitLabel="Empfänger anlegen"
                onCancel={() => setShowCreatePanel(false)}
                onCreated={(created) => {
                  setCreditorAccount(created.account);
                  setCreditorName(created.name);
                  setShowCreatePanel(false);
                }}
              />
            ) : null}
          </div>
        </FormSection>

        {/* 3. Belegangaben */}
        <FormSection title="Belegangaben" icon={faFolderOpen}>
          <div className="space-y-4">
            <FieldShell
              as="div"
              label="Buchungstext"
              required
              error={errors.beschreibung?.message}
            >
              <p className="text-xs text-muted-foreground">
                Kurze Beschreibung wofür die Ausgabe getätigt wurde
              </p>
              <Field
                placeholder="z. B. Materialkosten Werkstatt"
                {...register("beschreibung", {
                  required: "Buchungstext ist erforderlich.",
                })}
              />
            </FieldShell>
            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label="Belegdatum"
                required
                error={errors.belegdatum?.message}
                type="date"
                {...register("belegdatum", {
                  required: "Belegdatum ist erforderlich.",
                })}
              />
              <Field
                label="Belegnummer"
                hint="Bitte möglichst die Nummer vom Beleg übernehmen. Nur wenn es keine gibt, leer lassen, dann wird sie automatisch vergeben."
                error={errors.belegnummer?.message}
                placeholder="z. B. RE-2024-001"
                {...register("belegnummer")}
              />
              <Field
                label="Betrag (€)"
                required
                hint="Format: 12,50"
                error={errors.betragEuro?.message}
                inputMode="decimal"
                placeholder="0,00"
                {...register("betragEuro", {
                  required: "Betrag ist erforderlich.",
                  pattern: {
                    value: euroAmountPattern,
                    message: euroAmountValidationMessage,
                  },
                })}
              />
              <NativeSelect
                label="Werkbereich/Projekt"
                required
                error={errors.costCenter2?.message}
                disabled={costCentersLoading}
                {...register("costCenter2", {
                  required: "Bitte einen Werkbereich/Projekt auswählen.",
                })}
              >
                <option value="">
                  {costCentersLoading ? "Wird geladen…" : "Bitte auswählen…"}
                </option>
                {costCenters.map((cc) => (
                  <option key={cc.value} value={cc.value}>
                    {cc.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <ReceiptTagField value={tags} onChange={setTags} reservedCount={1} />
          </div>
        </FormSection>

        {/* 4. Interne Notiz */}
        <InternalNoteSection textareaProps={register("notes")} />

        {result?.id ? (
          <div className="rounded-lg border border-success-border bg-success-soft px-4 py-3 text-sm text-foreground">
            <p className="font-medium">Ausgabe gespeichert!</p>
            <p className="text-foreground">Campai Beleg-ID: {result.id}</p>
            {result.uploadWarning ? (
              <p className="mt-1 text-foreground">{result.uploadWarning}</p>
            ) : null}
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
          <Button type="submit" kind="primary" size="large" disabled={isSubmitting}>
            {isSubmitting ? "Wird gespeichert…" : "Ausgabe speichern"}
          </Button>
        </div>
      </form>
    </BookingPageShell>
  );
}
