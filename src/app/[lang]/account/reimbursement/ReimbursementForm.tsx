"use client";

// Das eine Rückerstattungsformular — für Mitglieder wie für die Buchhaltung,
// die von /receipts hierher verlinkt. Bitte keine zweite Variante anlegen:
// Was jemand darf, steuern Props aus der Seite (eigener Kreditor,
// `canChooseRecipient`), nicht ein Modus.
//
// Empfänger ist zunächst immer die angemeldete Person: ihr Campai-Kreditor,
// sonst Name und IBAN (Buchung auf den Sammel-Kreditor, Bankverbindung als
// Campai-Notiz). Nur mit Buchhaltungsrecht lässt sich ein anderer Kreditor
// suchen oder anlegen — die Suche zeigt fremde Namen und IBANs.
//
// Aus den Angaben entsteht ein Eigenbeleg als erste Seite; die hochgeladenen
// Quittungen hängen als weitere Seiten im selben PDF.

import { useCallback, useEffect, useState } from "react";
import { PDFDocument } from "pdf-lib";
import { useFieldArray, useForm } from "react-hook-form";
import {
  faFolderOpen,
  faPlus,
  faTrash,
  faUser,
} from "@fortawesome/free-solid-svg-icons";

import Button from "@/components/knglmrt/Button";
import BookingPageShell from "../../components/ui/BookingPageShell";
import CreditorCreatePanel from "../../components/ui/creditor-create-panel";
import SelectedCreditorBadge from "../../components/ui/selected-creditor-badge";
import InternalNoteSection from "../../components/ui/InternalNoteSection";
import ReceiptUploadSection from "../../components/ui/ReceiptUploadSection";
import ReceiptTagField from "../../receipts/ReceiptTagField";
import PageTitle from "../../components/PageTitle";
import {
  AutocompleteInput,
  type Suggestion,
} from "../../components/ui/autocomplete-input";
import type { CampaiContactCreditor } from "@/lib/campai-contact-profile";
import Field from "@/components/knglmrt/Field";
import FieldShell from "@/components/knglmrt/FieldShell";
import FormSection from "@/components/knglmrt/FormSection";
import NativeSelect from "@/components/knglmrt/NativeSelect";
import {
  euroAmountPattern,
  euroAmountValidationMessage,
} from "@/lib/euro-input";
import { mergeReceiptFilesToPdf } from "@/lib/merge-receipt-files";
import {
  associationName,
  bytesToBase64,
  createReceiptNumber,
  createReceiptPdf,
  RUECKERSTATTUNG_PDF,
} from "../../receipts/receipt-pdf";

type PositionValue = {
  betragEuro: string;
  beschreibung: string;
  kostenstelle: string;
};

type CostCenterOption = {
  value: string;
  label: string;
};

type FormValues = {
  betreff: string;
  belegdatum: string;
  empfaengerName: string;
  iban: string;
  bic: string;
  positions: PositionValue[];
  notiz: string;
};

const emptyPosition = (): PositionValue => ({
  betragEuro: "",
  beschreibung: "",
  kostenstelle: "",
});

const formatEuro = (value: string) => {
  const amount = Number.parseFloat(value.trim().replace(",", "."));
  return Number.isFinite(amount)
    ? amount.toLocaleString("de-DE", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : value.trim();
};

const sumEuro = (positions: PositionValue[]) => {
  const cents = positions.reduce((sum, position) => {
    const amount = Number.parseFloat(
      position.betragEuro.trim().replace(",", "."),
    );
    return Number.isFinite(amount) ? sum + Math.round(amount * 100) : sum;
  }, 0);
  return (cents / 100).toFixed(2);
};

const fetchJson = async <T,>(url: string, init?: RequestInit) => {
  const response = await fetch(url, init);
  const data = (await response.json()) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(data.error ?? "Request failed");
  }
  return data;
};

const REIMBURSEMENT_DESCRIPTION =
  "Wenn du etwas für den Verein bezahlt oder gekauft hast und nun die Kohle wieder haben willst kannst du das hier einreichen. Die Ausgabe wird dann bei nächster Gelegenheit via Überweisung an das angegebene Konto rückerstattet. Falls es dringend ist bitte via Mail Bescheid geben unter vorstand@konglomerat.org";

const IBAN_PATTERN = /^[A-Z]{2}[0-9A-Z]{13,32}$/;
const normalizeIban = (value: string) =>
  value.replace(/\s+/g, "").toUpperCase();

export default function ReimbursementForm({
  creatorName,
  defaultName = "",
  ownCreditor = null,
  canChooseRecipient = false,
}: {
  /** Angemeldete Person; steht als „Erstellt von“ auf dem Eigenbeleg. */
  creatorName: string;
  /** Vorbelegter Name, wenn es keinen eigenen Kreditor gibt. */
  defaultName?: string;
  /** Eigener Campai-Kreditor, vorausgewählt. */
  ownCreditor?: CampaiContactCreditor | null;
  /** Buchhaltungsrecht: darf einen anderen Kreditor wählen. */
  canChooseRecipient?: boolean;
}) {
  const emptyValues = (): FormValues => ({
    betreff: "",
    belegdatum: "",
    empfaengerName: ownCreditor?.name ?? defaultName,
    iban: "",
    bic: "",
    positions: [emptyPosition()],
    notiz: "",
  });

  const {
    register,
    control,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = useForm<FormValues>({
    mode: "onChange",
    defaultValues: emptyValues(),
  });

  const { fields, append, remove } = useFieldArray({
    control,
    name: "positions",
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  // File state — multiple files get bundled into a single PDF
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  // Optionale Tags; „API“ setzt der Server selbst dazu.
  const [tags, setTags] = useState<string[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenterOption[]>([]);
  const [costCentersLoading, setCostCentersLoading] = useState(true);
  const [costCentersError, setCostCentersError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    id?: string | null;
    uploadWarning?: string;
    error?: string;
  } | null>(null);

  // ── Empfänger ──────────────────────────────────────────────────────────
  // „own“: die angemeldete Person. „other“: frei gewählter Kreditor, nur mit
  // Buchhaltungsrecht.
  const [recipient, setRecipient] = useState<"own" | "other">("own");
  const [creditorAccount, setCreditorAccount] = useState<number | null>(null);
  const [creditorName, setCreditorName] = useState("");
  const [showCreatePanel, setShowCreatePanel] = useState(false);

  const handleCreditorSelect = useCallback((suggestion: Suggestion) => {
    setCreditorAccount(suggestion.account);
    setCreditorName(suggestion.name);
    setShowCreatePanel(false);
  }, []);

  const handleCreateNew = useCallback((name: string) => {
    setCreditorAccount(null);
    setCreditorName(name);
    setShowCreatePanel(true);
  }, []);

  const chooseOwnRecipient = useCallback(() => {
    setRecipient("own");
    setCreditorAccount(null);
    setCreditorName("");
    setShowCreatePanel(false);
    setValue("empfaengerName", ownCreditor?.name ?? defaultName);
  }, [defaultName, ownCreditor, setValue]);

  const chooseOtherRecipient = useCallback(() => {
    setRecipient("other");
    setValue("empfaengerName", "");
  }, [setValue]);

  // Eigener Kreditor ohne hinterlegte IBAN: Bankverbindung trotzdem abfragen,
  // sonst weiß niemand, wohin überwiesen wird.
  const askForIban =
    recipient === "own" && (!ownCreditor || !ownCreditor.iban);

  useEffect(() => {
    let active = true;

    const loadCostCenters = async () => {
      try {
        setCostCentersLoading(true);
        // Erstatten lässt sich auf jede buchbare Kostenstelle; ob ein fremder
        // Empfänger dazu passt, prüft die API.
        const response = await fetchJson<{ costCenters: CostCenterOption[] }>(
          "/api/campai/cost-centers?forReimbursement=1",
        );

        if (!active) {
          return;
        }

        const items = response.costCenters ?? [];
        setCostCenters(items);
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

    loadCostCenters();

    return () => {
      active = false;
    };
  }, []);

  const onSubmit = async (values: FormValues) => {
    setIsSubmitting(true);
    setResult(null);

    try {
      if (selectedFiles.length === 0) {
        setResult({ error: "Bitte eine Belegdatei hochladen." });
        return;
      }

      // Erst die Anhänge bündeln, damit der Eigenbeleg die Seitenzahl kennt.
      const attachments = await mergeReceiptFilesToPdf(selectedFiles);
      const attachmentPages = (
        await PDFDocument.load(await attachments.arrayBuffer())
      ).getPageCount();

      const receiptNumber = createReceiptNumber(
        RUECKERSTATTUNG_PDF,
        values.belegdatum,
      );
      const costCenterLabels = [
        ...new Set(
          values.positions.map(
            (position) =>
              costCenters.find((cc) => cc.value === position.kostenstelle)
                ?.label ?? position.kostenstelle,
          ),
        ),
      ];
      const recipientAccount =
        recipient === "other" ? creditorAccount : (ownCreditor?.account ?? null);
      if (recipient === "other" && !recipientAccount) {
        setResult({ error: "Bitte einen Empfänger auswählen oder anlegen." });
        return;
      }
      const receiverName =
        recipient === "other"
          ? creditorName || values.empfaengerName
          : (ownCreditor?.name ?? values.empfaengerName);
      const cover = await createReceiptPdf(
        {
          reason: "Rückerstattung",
          occasion: values.betreff,
          basis: values.positions
            .map(
              (position) =>
                `${formatEuro(position.betragEuro)} € – ${position.beschreibung.trim()}`,
            )
            .join("\n"),
          transactionDate: values.belegdatum,
          amount: sumEuro(values.positions),
          receiptNumber,
          senderName: associationName,
          senderArea: costCenterLabels.join(", "),
          receiverName,
          receiverAccount: recipientAccount ? String(recipientAccount) : undefined,
          createdBy: creatorName,
          totalPages: 1 + attachmentPages,
        },
        RUECKERSTATTUNG_PDF,
      );
      const datei = await mergeReceiptFilesToPdf(
        [
          new File([cover.bytes as BlobPart], cover.fileName, {
            type: "application/pdf",
          }),
          attachments,
        ],
        cover.fileName,
      );

      const bytes = new Uint8Array(await datei.arrayBuffer());
      const internalNote = values.notiz?.trim() ?? "";

      const response = await fetch("/api/campai/reimbursement", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          betreff: values.betreff,
          belegdatum: values.belegdatum,
          receiptNumber,
          empfaengerName: receiverName,
          creditorAccount: recipientAccount ?? undefined,
          ...(askForIban
            ? { iban: normalizeIban(values.iban), bic: values.bic.trim() }
            : {}),
          positions: values.positions,
          internalNote,
          tags,
          receiptFileBase64: bytesToBase64(bytes),
          receiptFileName: datei.name,
          receiptFileContentType: "application/pdf",
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        setResult({ error: payload.error ?? "Speichern fehlgeschlagen." });
        return;
      }

      const payload = (await response.json().catch(() => ({}))) as {
        id?: string | null;
        uploadWarning?: string;
      };

      setResult({
        id: payload.id ?? null,
        uploadWarning: payload.uploadWarning,
      });

      // Alle Felder auf den leeren Ausgangszustand zurücksetzen.
      reset(emptyValues());

      setSelectedFiles([]);
      setTags([]);
      chooseOwnRecipient();
    } catch (error) {
      // Meist ein Anhang, den pdf-lib nicht lesen kann (z. B. verschlüsselt).
      setResult({
        error:
          error instanceof Error
            ? `Beleg-PDF konnte nicht erstellt werden: ${error.message}`
            : "Beleg-PDF konnte nicht erstellt werden.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <BookingPageShell>
      <div className="space-y-2">
        <PageTitle
          backLink={{ href: "/account", label: "Zurück", preferHistory: true }}
          title="Rückerstattung einreichen"
          subTitle={REIMBURSEMENT_DESCRIPTION}
        />
        <p className="text-muted-foreground">
          Pflichtfelder sind mit * markiert.
        </p>
      </div>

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
        />

        {/* 2. Wer erhält die Rückerstattung? */}
        <FormSection title="Wer erhält die Rückerstattung?" icon={faUser}>
          {recipient === "own" ? (
            <div className="space-y-4">
              {ownCreditor ? (
                <SelectedCreditorBadge
                  account={ownCreditor.account}
                  entityLabel="Dein Kreditorkonto"
                  fallbackName={ownCreditor.name}
                  onClear={canChooseRecipient ? chooseOtherRecipient : undefined}
                />
              ) : null}

              {askForIban ? (
                <div className="grid gap-4 md:grid-cols-3">
                  {ownCreditor ? null : (
                    <Field
                      label="Kontoinhaber*in"
                      required
                      error={errors.empfaengerName?.message}
                      autoComplete="name"
                      {...register("empfaengerName", {
                        required: "Name ist erforderlich.",
                        shouldUnregister: true,
                      })}
                    />
                  )}
                  <Field
                    label="IBAN"
                    required
                    hint={
                      ownCreditor
                        ? "Für dein Kreditorkonto ist keine IBAN hinterlegt."
                        : "Auf dieses Konto überweisen wir die Erstattung."
                    }
                    error={errors.iban?.message}
                    autoComplete="off"
                    placeholder="DE00 0000 0000 0000 0000 00"
                    {...register("iban", {
                      required: "IBAN ist erforderlich.",
                      validate: (value) =>
                        IBAN_PATTERN.test(normalizeIban(value)) ||
                        "Bitte eine gültige IBAN angeben.",
                      shouldUnregister: true,
                    })}
                  />
                  <Field
                    label="BIC"
                    hint="Nur bei ausländischen Konten nötig."
                    autoComplete="off"
                    {...register("bic", { shouldUnregister: true })}
                  />
                </div>
              ) : null}

              {canChooseRecipient ? (
                <Button
                  type="button"
                  kind="secondary"
                  size="small"
                  onClick={chooseOtherRecipient}
                >
                  Anderen Empfänger wählen
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="space-y-4">
              <FieldShell
                as="div"
                label="Empfänger auswählen oder neu anlegen"
                required
                error={errors.empfaengerName?.message}
              >
                <AutocompleteInput
                  placeholder="Name eingeben…"
                  showCreateOption
                  onSelect={handleCreditorSelect}
                  onCreateNew={handleCreateNew}
                  {...register("empfaengerName", {
                    required: "Empfängername ist erforderlich.",
                    shouldUnregister: true,
                  })}
                />
              </FieldShell>

              {creditorAccount ? (
                <SelectedCreditorBadge
                  account={creditorAccount}
                  fallbackName={creditorName}
                  onClear={() => {
                    setCreditorAccount(null);
                    setCreditorName("");
                    setValue("empfaengerName", "");
                  }}
                />
              ) : null}

              {showCreatePanel && !creditorAccount ? (
                <CreditorCreatePanel
                  initialName={creditorName}
                  onCancel={() => setShowCreatePanel(false)}
                  onCreated={(created) => {
                    setCreditorAccount(created.account);
                    setCreditorName(created.name);
                    setShowCreatePanel(false);
                  }}
                />
              ) : null}

              <Button
                type="button"
                kind="secondary"
                size="small"
                onClick={chooseOwnRecipient}
              >
                {ownCreditor ? "Zurück zu deinem Kreditorkonto" : "Zurück zu dir"}
              </Button>
            </div>
          )}
        </FormSection>

        {/* 3. Belegangaben */}
        <FormSection title="Belegangaben" icon={faFolderOpen}>
          <div className="space-y-5">
            <div className="grid gap-4 md:grid-cols-3">
              <Field
                label="Anlass"
                required
                hint="Wofür war die Ausgabe?"
                error={errors.betreff?.message}
                placeholder="z. B. Material für Werkstatt"
                {...register("betreff", {
                  required: "Anlass ist erforderlich.",
                })}
              />

              <Field
                label="Datum der Transaktion"
                required
                hint="Wann fand die Transaktion statt?"
                error={errors.belegdatum?.message}
                type="date"
                {...register("belegdatum", {
                  required: "Das Transaktionsdatum ist erforderlich.",
                })}
              />

              {/* Nebensache, darum nur ein Drittel der Breite. */}
              <ReceiptTagField
                value={tags}
                onChange={setTags}
                reservedCount={1}
                hint="Optional."
              />
            </div>

            {/* Einzelne Positionen */}
            <div className="space-y-4 border-t border-border pt-5">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-foreground">
                  Einzelne Positionen
                </h3>
                <p className="text-xs text-muted-foreground">
                  Hier bitte auflisten was alles bezahlt wurde.
                </p>
              </div>
              {fields.map((field, index) => (
                <div
                  key={field.id}
                  className="space-y-3 rounded-lg border border-border p-2 sm:p-3"
                >
                  <div className="grid gap-3 md:grid-cols-3">
                    <Field
                      label="Betrag in Euro"
                      required
                      error={errors.positions?.[index]?.betragEuro?.message}
                      inputMode="decimal"
                      placeholder="z. B. 12,90"
                      {...register(`positions.${index}.betragEuro` as const, {
                        required: "Betrag ist erforderlich.",
                        pattern: {
                          value: euroAmountPattern,
                          message: euroAmountValidationMessage,
                        },
                      })}
                    />

                    <Field
                      label="Beschreibung"
                      required
                      error={errors.positions?.[index]?.beschreibung?.message}
                      placeholder="z. B. Material"
                      {...register(`positions.${index}.beschreibung` as const, {
                        required: "Beschreibung ist erforderlich.",
                      })}
                    />

                    <NativeSelect
                      label="Kostenstelle"
                      required
                      error={errors.positions?.[index]?.kostenstelle?.message}
                      disabled={costCentersLoading || costCenters.length === 0}
                      {...register(`positions.${index}.kostenstelle` as const, {
                        required: "Bitte eine Kostenstelle auswählen.",
                      })}
                    >
                      <option value="">
                        {costCentersLoading
                          ? "Kostenstellen werden geladen..."
                          : "Kostenstelle auswählen"}
                      </option>
                      {costCenters.map((costCenter) => (
                        <option key={costCenter.value} value={costCenter.value}>
                          {costCenter.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>

                  {fields.length > 1 ? (
                    <Button
                      type="button"
                      kind="danger-secondary"
                      icon={faTrash}
                      onClick={() => remove(index)}
                    >
                      Position entfernen
                    </Button>
                  ) : null}
                </div>
              ))}

              <Button
                type="button"
                icon={faPlus}
                onClick={() => append(emptyPosition())}
              >
                Position hinzufügen
              </Button>
            </div>
          </div>
        </FormSection>

        {/* 4. Interne Notiz */}
        <InternalNoteSection
          hint="Wird in der Buchhaltung (Campai) als Kommentar hinterlegt und ist auch nur dort sichtbar"
          error={errors.notiz?.message}
          textareaProps={register("notiz")}
        />

        <div className="flex flex-wrap items-center gap-3">
          <div className="mr-auto flex flex-wrap items-center gap-3">
            {result && !result.error ? (
              <p className="text-sm text-foreground">
                Danke! Die Rückerstattung ist eingereicht.
              </p>
            ) : null}

            {result?.uploadWarning ? (
              <p className="text-sm text-foreground">{result.uploadWarning}</p>
            ) : null}

            {result?.error ? (
              <p className="text-sm text-destructive">{result.error}</p>
            ) : null}
          </div>

          <div className="ml-auto flex items-center justify-end gap-3">
            <Button
              type="button"
              kind="secondary"
              size="large"
              href="/account"
            >
              Abbrechen
            </Button>
            <Button
              type="submit"
              kind="primary"
              size="large"
              disabled={isSubmitting}
            >
              {isSubmitting ? "Wird gesendet…" : "Rückerstattung absenden"}
            </Button>
          </div>
        </div>
      </form>
    </BookingPageShell>
  );
}
