"use client";

// Rechnung oder Angebot anlegen: links das Formular, rechts das Dokument live.
// Beide teilen sich alle Angaben; beim Umschalten bleibt alles stehen. Campais
// Angebote kennen keine Zahlungsart und kein Lieferdatum, die Felder fehlen
// dort deshalb.
import { useEffect, useMemo, useState } from "react";

import Button from "@/components/knglmrt/Button";
import Choice from "@/components/knglmrt/Choice";
import Dialog from "@/components/knglmrt/Dialog";
import Field from "@/components/knglmrt/Field";
import FieldShell from "@/components/knglmrt/FieldShell";
import NativeSelect from "@/components/knglmrt/NativeSelect";
import { SegmentedControl } from "@/components/knglmrt/SegmentedControl";
import Textarea from "@/components/knglmrt/Textarea";
import {
  type CampaiCashRegisterBalanceSummary,
  cashRegisterAccountForCostCenter2,
} from "@/lib/campai-cash-register-balances";
import type { CampaiPaymentMethodType } from "@/lib/campai-payment-methods";
import {
  DEFAULT_DUE_DAYS,
  addDays,
  computeSalesTotals,
  parseEuroToCents,
  parseQuantity,
  type SalesDocumentKind,
  type SalesTaxRate,
} from "@/lib/sales-document";

import BookingPageShell from "../../components/ui/BookingPageShell";
import {
  AutocompleteInput,
  type Suggestion as DebtorSuggestion,
} from "../../components/ui/autocomplete-input";
import DebtorCreatePanel from "../../components/ui/debtor-create-panel";
import type { ProductSuggestion } from "../../components/ui/product-autocomplete-input";
import SelectedDebtorBadge from "../../components/ui/selected-debtor-badge";
import ReceiptTagField from "../ReceiptTagField";
import ReceiptsPageHeader from "../create/header";
import DocumentPreview from "./DocumentPreview";
import FormStep from "./FormStep";
import PositionsEditor, {
  type CostCenterOption,
  type SalesPosition,
} from "./PositionsEditor";

type PaymentMethod = "" | CampaiPaymentMethodType;

type PaymentMethodOption = {
  value: CampaiPaymentMethodType;
  label: string;
};

type BankConnectionOption = {
  value: string;
  label: string;
  account?: string;
  iban?: string;
  bic?: string;
  bankName?: string;
};

const KIND_OPTIONS: { value: SalesDocumentKind; label: string }[] = [
  { value: "offer", label: "Angebot" },
  { value: "invoice", label: "Rechnung" },
];

// Alles, worin sich Rechnung und Angebot im Formular unterscheiden.
const KIND_CONFIG: Record<
  SalesDocumentKind,
  {
    label: string;
    endpoint: string;
    introPlaceholder: string;
    dateLabel: string;
    dueLabel: string;
    dateStepTitle: string;
    noteScope: string;
  }
> = {
  invoice: {
    label: "Rechnung",
    endpoint: "/api/campai/receipts/invoice",
    introPlaceholder:
      "Für [text] erlauben wir Ihnen folgenden Betrag in Rechnung zu stellen",
    dateLabel: "Rechnungsdatum",
    dueLabel: "Zahlbar bis",
    dateStepTitle: "Bezahlung",
    noteScope: "steht nicht auf der Rechnung",
  },
  offer: {
    label: "Angebot",
    endpoint: "/api/campai/receipts/offer",
    introPlaceholder:
      "Für [text] erlauben wir uns folgendes Angebot zu unterbreiten",
    dateLabel: "Angebotsdatum",
    dueLabel: "Gültig bis",
    dateStepTitle: "Gültigkeit",
    noteScope: "steht nicht auf dem Angebot",
  },
};

const DUE_DAY_OPTIONS = ["7", "14", "30"].map((days) => ({
  value: days,
  label: `${days} Tage`,
}));

// Option im Feld „Bereich/Projekt“, wenn jede Position ihren eigenen hat.
const SPLIT_COST_CENTERS = "split";

const fetchJson = async <T,>(url: string, init?: RequestInit) => {
  const response = await fetch(url, init);
  const data = (await response.json()) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(data.error ?? "Request failed");
  }
  return data;
};

const createPosition = (costCenter2 = ""): SalesPosition => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  description: "",
  unit: "",
  quantity: "",
  unitAmountEuro: "",
  taxRate: "0",
  costCenter2,
});

/** Unberührte Zeilen zählen nicht, angefangene müssen vollständig sein. */
const isPositionStarted = (position: SalesPosition) =>
  Boolean(
    position.description.trim() ||
      position.quantity.trim() ||
      position.unitAmountEuro.trim(),
  );

const formatCentsForInput = (value?: number) => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "";
  }

  return (value / 100).toFixed(2).replace(".", ",");
};

const normalizeTaxRate = (value: unknown): SalesTaxRate =>
  value === "7" || value === "19" ? value : "0";

const DEFAULT_COST_CENTER2 = "50";
const DEFAULT_TRANSFER_ACCOUNT = "17100";

const getDefaultCostCenter2 = (items: CostCenterOption[]) => {
  const preferred = items.find((item) => item.value === DEFAULT_COST_CENTER2);
  return preferred?.value ?? items[0]?.value ?? "";
};

export default function SalesDocumentForm({
  today,
}: {
  /** YYYY-MM-DD */
  today: string;
}) {
  const [kind, setKind] = useState<SalesDocumentKind>("invoice");
  const config = KIND_CONFIG[kind];
  const isInvoice = kind === "invoice";
  const [intro, setIntro] = useState("");
  const [note, setNote] = useState("");
  // Optionale Tags; „API“ setzt der Server selbst dazu.
  const [tags, setTags] = useState<string[]>([]);
  const [sendByMail, setSendByMail] = useState(false);
  const [recipientEmail, setRecipientEmail] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [zip, setZip] = useState("");
  const [city, setCity] = useState("");
  const [details1, setDetails1] = useState("");
  const [details2, setDetails2] = useState("");
  // „Bar bezahlt“: nach dem Anlegen bucht der Server eine Zahlung mit dieser
  // Barkasse auf die Rechnung. Frei wählbar, weil Positionen verschiedene
  // Kostenstellen haben können.
  const [paidInCash, setPaidInCash] = useState(false);
  const [cashRegisterAccount, setCashRegisterAccount] = useState("");
  const [cashRegisters, setCashRegisters] = useState<
    CampaiCashRegisterBalanceSummary["registers"]
  >([]);
  const [cashRegistersLoading, setCashRegistersLoading] = useState(false);
  const [cashRegistersError, setCashRegistersError] = useState<string | null>(
    null,
  );
  const [hasLoadedCashRegisters, setHasLoadedCashRegisters] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("");
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodOption[]>(
    [],
  );
  const [paymentMethodsLoading, setPaymentMethodsLoading] = useState(true);
  const [paymentMethodsError, setPaymentMethodsError] = useState<string | null>(
    null,
  );
  const [bankConnections, setBankConnections] = useState<
    BankConnectionOption[]
  >([]);
  const [selectedCashAccountId, setSelectedCashAccountId] = useState("");
  const [bankConnectionsLoading, setBankConnectionsLoading] = useState(false);
  const [bankConnectionsError, setBankConnectionsError] = useState<
    string | null
  >(null);
  const [hasLoadedBankConnections, setHasLoadedBankConnections] =
    useState(false);
  const [documentDate, setDocumentDate] = useState(today);
  // Frist in Tagen ab Datum oder, sobald jemand ein Datum wählt, dieses.
  const [dueDays, setDueDays] = useState<number | null>(DEFAULT_DUE_DAYS);
  const [customDueDate, setCustomDueDate] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");
  const [debtorAccount, setDebtorAccount] = useState<number | null>(null);
  const [debtorName, setDebtorName] = useState("");
  const [showCreateDebtorPanel, setShowCreateDebtorPanel] = useState(false);
  const [showUpdateDebtorPanel, setShowUpdateDebtorPanel] = useState(false);
  const [debtorError, setDebtorError] = useState<string | null>(null);
  const [positions, setPositions] = useState<SalesPosition[]>([
    createPosition(),
  ]);
  const [splitCostCenters, setSplitCostCenters] = useState(false);
  const [costCenters, setCostCenters] = useState<CostCenterOption[]>([]);
  const [costCentersLoading, setCostCentersLoading] = useState(true);
  const [costCentersError, setCostCentersError] = useState<string | null>(null);
  const [isNet, setIsNet] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);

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

        const items = response.costCenters ?? [];
        setCostCenters(items);
        setCostCentersError(null);

        if (items.length > 0) {
          const defaultValue = getDefaultCostCenter2(items);
          setPositions((prev) =>
            prev.map((position) =>
              position.costCenter2
                ? position
                : { ...position, costCenter2: defaultValue },
            ),
          );
        }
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

  useEffect(() => {
    let active = true;

    const loadPaymentMethods = async () => {
      try {
        setPaymentMethodsLoading(true);
        const response = await fetchJson<{
          paymentMethods: PaymentMethodOption[];
        }>("/api/campai/payment-methods");

        if (!active) {
          return;
        }

        const items = response.paymentMethods ?? [];
        setPaymentMethods(items);
        setPaymentMethodsError(
          items.length === 0
            ? "Es wurden keine vorhandenen Zahlungsarten in Campai gefunden."
            : null,
        );
        setPaymentMethod((current) =>
          current && items.some((item) => item.value === current)
            ? current
            : "",
        );
      } catch (error) {
        if (!active) {
          return;
        }
        setPaymentMethods([]);
        setPaymentMethodsError(
          error instanceof Error
            ? error.message
            : "Zahlungsarten konnten nicht geladen werden.",
        );
      } finally {
        if (active) {
          setPaymentMethodsLoading(false);
        }
      }
    };

    loadPaymentMethods();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (paymentMethod !== "sepaCreditTransfer" || hasLoadedBankConnections) {
      return;
    }

    let active = true;

    const loadBankConnections = async () => {
      try {
        setBankConnectionsLoading(true);
        const response = await fetchJson<{
          bankConnections: BankConnectionOption[];
        }>("/api/campai/bank-connections");

        if (!active) {
          return;
        }

        const items = response.bankConnections ?? [];
        setBankConnections(items);
        setBankConnectionsError(
          items.length === 0
            ? "Es wurden keine Konten in Campai gefunden."
            : null,
        );
        setSelectedCashAccountId((current) => {
          if (current && items.some((item) => item.value === current)) {
            return current;
          }

          const preferredAccount = items.find(
            (item) => item.account === DEFAULT_TRANSFER_ACCOUNT,
          );

          if (preferredAccount) {
            return preferredAccount.value;
          }

          return items.length === 1 ? items[0].value : "";
        });
        setHasLoadedBankConnections(true);
      } catch (error) {
        if (!active) {
          return;
        }

        setBankConnections([]);
        setBankConnectionsError(
          error instanceof Error
            ? error.message
            : "Konten konnten nicht geladen werden.",
        );
      } finally {
        if (active) {
          setBankConnectionsLoading(false);
        }
      }
    };

    loadBankConnections();

    return () => {
      active = false;
    };
  }, [hasLoadedBankConnections, paymentMethod]);

  useEffect(() => {
    if (!paidInCash || hasLoadedCashRegisters) {
      return;
    }

    let active = true;

    const loadCashRegisters = async () => {
      try {
        setCashRegistersLoading(true);
        const response = await fetchJson<CampaiCashRegisterBalanceSummary>(
          "/api/campai/cash-registers",
        );

        if (!active) {
          return;
        }

        const items = [...(response.registers ?? [])].sort((a, b) =>
          a.name.localeCompare(b.name, "de"),
        );
        setCashRegisters(items);
        setCashRegistersError(
          items.length === 0
            ? "Es wurden keine Barkassen in Campai gefunden."
            : null,
        );
        setHasLoadedCashRegisters(true);
      } catch (error) {
        if (!active) {
          return;
        }
        setCashRegisters([]);
        setCashRegistersError(
          error instanceof Error
            ? error.message
            : "Barkassen konnten nicht geladen werden.",
        );
      } finally {
        if (active) {
          setCashRegistersLoading(false);
        }
      }
    };

    loadCashRegisters();

    return () => {
      active = false;
    };
  }, [hasLoadedCashRegisters, paidInCash]);

  // Gehören alle Positionen zum selben Werkbereich, ist dessen Kasse der
  // naheliegende Vorschlag. Eine bewusst gewählte Kasse bleibt stehen.
  const suggestedCashRegisterAccount = useMemo(() => {
    const accounts = new Set(
      positions.map((position) =>
        cashRegisterAccountForCostCenter2(position.costCenter2),
      ),
    );
    if (accounts.size !== 1) {
      return "";
    }
    const [account] = accounts;
    return account &&
      cashRegisters.some((register) => register.account === account)
      ? String(account)
      : "";
  }, [cashRegisters, positions]);

  useEffect(() => {
    if (!paidInCash || cashRegisterAccount || !suggestedCashRegisterAccount) {
      return;
    }
    setCashRegisterAccount(suggestedCashRegisterAccount);
  }, [cashRegisterAccount, paidInCash, suggestedCashRegisterAccount]);

  const handlePaidInCashChange = (checked: boolean) => {
    setPaidInCash(checked);
    if (
      checked &&
      !paymentMethod &&
      paymentMethods.some((item) => item.value === "cash")
    ) {
      setPaymentMethod("cash");
    }
  };

  const startedPositions = useMemo(
    () => positions.filter(isPositionStarted),
    [positions],
  );

  const validPositions = useMemo(
    () =>
      startedPositions.flatMap((position) => {
        const quantity = parseQuantity(position.quantity);
        const unitAmount = parseEuroToCents(position.unitAmountEuro);
        const description = position.description.trim();
        if (
          !description ||
          quantity === null ||
          unitAmount === null ||
          !position.costCenter2
        ) {
          return [];
        }
        return [
          {
            id: position.id,
            description,
            unit: position.unit.trim(),
            quantity,
            unitAmount,
            taxRate: position.taxRate,
            costCenter2: position.costCenter2,
          },
        ];
      }),
    [startedPositions],
  );

  const previewPositions = useMemo(
    () =>
      startedPositions.map((position) => ({
        id: position.id,
        description: position.description,
        unit: position.unit,
        quantity: parseQuantity(position.quantity),
        unitAmount: parseEuroToCents(position.unitAmountEuro),
        taxRate: position.taxRate,
      })),
    [startedPositions],
  );

  // Summiert, was in der Vorschau steht — auch wenn noch die Bezeichnung fehlt.
  const totals = useMemo(
    () =>
      computeSalesTotals(
        previewPositions.flatMap(({ quantity, unitAmount, taxRate }) =>
          quantity === null || unitAmount === null
            ? []
            : [{ quantity, unitAmount, taxRate }],
        ),
        isNet,
      ),
    [isNet, previewPositions],
  );

  const dueDateInput =
    dueDays !== null ? addDays(documentDate, dueDays) : customDueDate;
  // Ohne Angabe gilt die übliche Frist.
  const dueDate = dueDateInput || addDays(documentDate, DEFAULT_DUE_DAYS);

  // „Bar bezahlt“ ohne Zahlungsart legt der Server als Barzahlung an.
  const effectivePaymentMethod: PaymentMethod =
    paymentMethod || (paidInCash ? "cash" : "");

  const handleDebtorSelect = async (suggestion: DebtorSuggestion) => {
    setDebtorAccount(suggestion.account);
    setDebtorName(suggestion.name);
    setShowCreateDebtorPanel(false);
    setShowUpdateDebtorPanel(false);
    setDebtorError(null);

    if (
      suggestion.paymentMethodType &&
      paymentMethods.some((item) => item.value === suggestion.paymentMethodType)
    ) {
      setPaymentMethod(suggestion.paymentMethodType as PaymentMethod);
    }

    try {
      const params = new URLSearchParams({
        account: String(suggestion.account),
      });
      const response = await fetchJson<{
        debtor?: {
          account?: number | null;
          name?: string;
          email?: string;
          paymentMethodType?: CampaiPaymentMethodType | null;
          address?: {
            country?: string;
            state?: string;
            zip?: string;
            city?: string;
            addressLine?: string;
            details1?: string;
            details2?: string;
          } | null;
        } | null;
      }>(`/api/campai/debtors?${params.toString()}`);
      const debtor = response.debtor;

      if (!debtor) {
        return;
      }

      setRecipientEmail(debtor.email ?? "");
      setAddressLine(debtor.address?.addressLine ?? "");
      setZip(debtor.address?.zip ?? "");
      setCity(debtor.address?.city ?? "");
      setDetails1(debtor.address?.details1 ?? "");
      setDetails2(debtor.address?.details2 ?? "");

      if (
        debtor.paymentMethodType &&
        paymentMethods.some((item) => item.value === debtor.paymentMethodType)
      ) {
        setPaymentMethod(debtor.paymentMethodType);
      }
    } catch (error) {
      setDebtorError(
        error instanceof Error
          ? error.message
          : "Debitorendaten konnten nicht übernommen werden.",
      );
    }
  };

  const handleCreateDebtor = (name: string) => {
    setDebtorAccount(null);
    setDebtorName(name);
    setShowCreateDebtorPanel(true);
    setShowUpdateDebtorPanel(false);
    setDebtorError(null);
  };

  const resetDebtor = () => {
    setDebtorAccount(null);
    setDebtorName("");
    setShowCreateDebtorPanel(false);
    setShowUpdateDebtorPanel(false);
    setDebtorError(null);
  };

  const updatePosition = (
    id: string,
    patch: Partial<Omit<SalesPosition, "id">>,
  ) => {
    setPositions((prev) =>
      prev.map((position) =>
        position.id === id ? { ...position, ...patch } : position,
      ),
    );
  };

  const handleProductSelect = (
    positionId: string,
    product: ProductSuggestion,
  ) => {
    // Bringt ein Produkt einen anderen Bereich mit als die übrigen
    // Positionen, wird der Bereich je Position sichtbar.
    const productCostCenter = product.costCenter2;
    if (
      productCostCenter &&
      positions.some(
        (position) =>
          position.id !== positionId &&
          position.costCenter2 !== productCostCenter,
      )
    ) {
      setSplitCostCenters(true);
    }

    setPositions((prev) =>
      prev.map((position) =>
        position.id === positionId
          ? {
              ...position,
              description: product.name,
              unit: product.unit ?? position.unit,
              quantity: position.quantity || "1",
              unitAmountEuro:
                typeof product.unitAmount === "number"
                  ? formatCentsForInput(product.unitAmount)
                  : position.unitAmountEuro,
              taxRate: normalizeTaxRate(product.taxCode),
              costCenter2: productCostCenter ?? position.costCenter2,
            }
          : position,
      ),
    );
  };

  const handleCostCenterChange = (value: string) => {
    if (value === SPLIT_COST_CENTERS) {
      setSplitCostCenters(true);
      return;
    }
    setSplitCostCenters(false);
    setPositions((prev) =>
      prev.map((position) => ({ ...position, costCenter2: value })),
    );
  };

  const addPosition = () => {
    setPositions((prev) => [
      ...prev,
      createPosition(
        prev[prev.length - 1]?.costCenter2 ||
          getDefaultCostCenter2(costCenters),
      ),
    ]);
  };

  const removePosition = (id: string) => {
    setPositions((prev) =>
      prev.length === 1 ? prev : prev.filter((position) => position.id !== id),
    );
  };

  const handleKindChange = (next: SalesDocumentKind) => {
    setKind(next);
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  // Was als Nächstes fehlt — steht neben der Taste, solange sie gesperrt ist.
  const missingHint = ((): string | null => {
    if (!debtorAccount) {
      return "Es fehlt noch ein Kunde: auswählen oder neu anlegen.";
    }
    if (!addressLine.trim() || !zip.trim() || !city.trim()) {
      return "Es fehlen noch Straße, PLZ oder Stadt.";
    }
    if (startedPositions.length === 0) {
      return "Es fehlt noch mindestens eine Position.";
    }
    const incompleteIndex = positions.findIndex(
      (position) =>
        isPositionStarted(position) &&
        !validPositions.some((valid) => valid.id === position.id),
    );
    if (incompleteIndex >= 0) {
      return positions[incompleteIndex].costCenter2
        ? `Position ${incompleteIndex + 1} braucht Bezeichnung, Menge und Preis (z. B. 12,50).`
        : `Position ${incompleteIndex + 1} braucht einen Bereich oder ein Projekt.`;
    }
    if (!documentDate) {
      return `Es fehlt noch das ${config.dateLabel}.`;
    }
    if (!isInvoice && dueDate < documentDate) {
      return "„Gültig bis“ liegt vor dem Angebotsdatum.";
    }
    if (isInvoice && paymentMethod === "sepaCreditTransfer" && !selectedCashAccountId) {
      return "Es fehlt noch das Konto für die Überweisung.";
    }
    if (isInvoice && paidInCash && !cashRegisterAccount) {
      return "Es fehlt noch die Barkasse, in die bezahlt wurde.";
    }
    if (sendByMail && !recipientEmail.trim()) {
      return "Für den Versand fehlt noch die E-Mail-Adresse.";
    }
    return null;
  })();

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (missingHint || submitting) {
      return;
    }
    // Eine Mail lässt sich nicht zurückholen — vorher noch einmal fragen.
    if (sendByMail) {
      setConfirmSendOpen(true);
      return;
    }
    void createDocument();
  };

  const createDocument = async () => {
    setConfirmSendOpen(false);
    setErrorMessage(null);
    setSuccessMessage(null);
    setSubmitting(true);
    try {
      const cashRegisterName = cashRegisters.find(
        (register) => String(register.account) === cashRegisterAccount,
      )?.name;
      // Den Zahlungsstatus gibt es nur bei Rechnungen.
      const statusNoteLine = !isInvoice
        ? ""
        : paidInCash
          ? `Status: bar bezahlt (${cashRegisterName ?? `Kasse ${cashRegisterAccount}`})`
          : "Status: offen";
      const internalNote = [note.trim(), statusNoteLine]
        .filter(Boolean)
        .join("\n");

      const response = await fetchJson<{
        id: string | null;
        noteWarning?: string;
        paymentWarning?: string;
      }>(config.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intro: intro.trim(),
          internalNote: internalNote || undefined,
          tags,
          sendByMail,
          recipientEmail: recipientEmail.trim() || undefined,
          debtorName: debtorName.trim(),
          customerNumber: debtorAccount,
          invoiceDate: documentDate,
          dueDate,
          isNet,
          address: {
            country: "DE",
            zip: zip.trim(),
            city: city.trim(),
            addressLine: addressLine.trim(),
            details1: details1.trim() || undefined,
            details2: details2.trim() || undefined,
          },
          positions: validPositions.map((position) => ({
            description: position.description,
            unit: position.unit,
            quantity: position.quantity,
            unitAmount: position.unitAmount,
            taxCode: position.taxRate,
            costCenter2: position.costCenter2,
          })),
          ...(isInvoice
            ? {
                paidCashRegisterAccount: paidInCash
                  ? cashRegisterAccount
                  : undefined,
                paymentMethod: paymentMethod || undefined,
                paymentCashAccountId:
                  paymentMethod === "sepaCreditTransfer"
                    ? selectedCashAccountId || undefined
                    : undefined,
                deliveryDate: deliveryDate || undefined,
              }
            : {}),
        }),
      });

      setSuccessMessage(
        response.id
          ? `${config.label} erstellt (ID: ${response.id})${
              isInvoice && paidInCash && !response.paymentWarning
                ? ", Barzahlung verbucht"
                : ""
            }.`
          : `${config.label} erfolgreich erstellt.`,
      );
      const warnings = [response.paymentWarning, response.noteWarning].filter(
        Boolean,
      );
      if (warnings.length > 0) {
        setErrorMessage(warnings.join(" "));
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : `${config.label} konnte nicht erstellt werden.`,
      );
    } finally {
      setSubmitting(false);
    }
  };

  const showCostCenterWarning =
    !costCentersLoading &&
    (costCenters.length === 0 || Boolean(costCentersError));

  return (
    <BookingPageShell>
      <ReceiptsPageHeader
        title={config.label}
        actions={
          <SegmentedControl
            value={kind}
            options={KIND_OPTIONS}
            onChange={handleKindChange}
            segmentClassName="sm:min-h-11 sm:px-5"
          />
        }
      />

      <form onSubmit={handleSubmit} className="@container" noValidate>
        <div className="flex flex-col gap-8 @min-[1000px]:grid @min-[1000px]:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)] @min-[1000px]:items-start">
          <div className="flex min-w-0 flex-col gap-10">
            <FormStep number={1} title="Für wen?">
              <div className="grid gap-4 sm:grid-cols-2">
                <FieldShell as="div" label="Kunde (Debitor)" required>
                  <AutocompleteInput
                    aria-label="Kunde (Debitor)"
                    apiPath="/api/campai/debtors"
                    entityLabelSingular="Debitor"
                    placeholder="Suchen oder neu anlegen"
                    showCreateOption
                    value={debtorName}
                    onChange={(event) => {
                      setDebtorName(event.target.value);
                      setDebtorAccount(null);
                      setDebtorError(null);
                      if (!event.target.value.trim()) {
                        setShowCreateDebtorPanel(false);
                      }
                    }}
                    onSelect={handleDebtorSelect}
                    onCreateNew={handleCreateDebtor}
                  />
                </FieldShell>
                <Field
                  label="E-Mail"
                  required={sendByMail}
                  type="email"
                  value={recipientEmail}
                  onChange={(event) => setRecipientEmail(event.target.value)}
                  placeholder="kunde@beispiel.de"
                />
              </div>

              {debtorAccount ? (
                <SelectedDebtorBadge
                  account={debtorAccount}
                  entityLabel="Debitor"
                  fallbackName={debtorName}
                  onClear={resetDebtor}
                  onEdit={() => setShowUpdateDebtorPanel((current) => !current)}
                />
              ) : null}

              {showUpdateDebtorPanel && debtorAccount ? (
                <DebtorCreatePanel
                  debtorAccount={debtorAccount}
                  initialName={debtorName}
                  onCancel={() => setShowUpdateDebtorPanel(false)}
                  onCreated={(result, draft) => {
                    setDebtorName(result.name);
                    setShowUpdateDebtorPanel(false);
                    setDebtorError(null);
                    setRecipientEmail(draft.email);
                    setAddressLine(draft.addressLine);
                    setZip(draft.zip);
                    setCity(draft.city);
                    setDetails1(draft.details);

                    if (
                      result.paymentMethodType &&
                      paymentMethods.some(
                        (item) => item.value === result.paymentMethodType,
                      )
                    ) {
                      setPaymentMethod(result.paymentMethodType as PaymentMethod);
                    }
                  }}
                />
              ) : null}

              {showCreateDebtorPanel && !debtorAccount ? (
                <DebtorCreatePanel
                  initialName={debtorName}
                  initialType="person"
                  initialDetails={details1}
                  initialAddressLine={addressLine}
                  initialZip={zip}
                  initialCity={city}
                  email={recipientEmail}
                  paymentMethodType={paymentMethod || undefined}
                  receiptSendMethod={
                    recipientEmail.trim()
                      ? sendByMail
                        ? "email"
                        : "postal"
                      : "postal"
                  }
                  onCancel={() => setShowCreateDebtorPanel(false)}
                  onCreated={(result, draft) => {
                    setDebtorAccount(result.account);
                    setDebtorName(result.name);
                    setShowCreateDebtorPanel(false);
                    setDebtorError(null);
                    setAddressLine(draft.addressLine);
                    setZip(draft.zip);
                    setCity(draft.city);
                    setDetails1(draft.details);

                    if (
                      result.paymentMethodType &&
                      paymentMethods.some(
                        (item) => item.value === result.paymentMethodType,
                      )
                    ) {
                      setPaymentMethod(result.paymentMethodType as PaymentMethod);
                    }
                  }}
                />
              ) : null}

              {debtorError ? (
                <p className="text-destructive">{debtorError}</p>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Straße"
                  required
                  value={addressLine}
                  maxLength={45}
                  onChange={(event) => setAddressLine(event.target.value)}
                />
                <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-4">
                  <Field
                    label="PLZ"
                    required
                    value={zip}
                    maxLength={10}
                    onChange={(event) => setZip(event.target.value)}
                  />
                  <Field
                    label="Stadt"
                    required
                    value={city}
                    maxLength={45}
                    onChange={(event) => setCity(event.target.value)}
                  />
                </div>
                <Field
                  label="Adresszusatz 1"
                  value={details1}
                  maxLength={45}
                  onChange={(event) => setDetails1(event.target.value)}
                />
                <Field
                  label="Adresszusatz 2"
                  value={details2}
                  maxLength={45}
                  onChange={(event) => setDetails2(event.target.value)}
                />
              </div>
            </FormStep>

            <FormStep number={2} title="Worum geht’s?">
              <Field
                label="Kurz beschrieben – steht so im Dokument"
                value={intro}
                maxLength={2000}
                onChange={(event) => setIntro(event.target.value)}
                placeholder={config.introPlaceholder}
              />
              <div className="grid gap-4 sm:grid-cols-2">
                {isInvoice ? (
                  <Field
                    label="Lieferdatum"
                    type="date"
                    value={deliveryDate}
                    onChange={(event) => setDeliveryDate(event.target.value)}
                  />
                ) : null}
                <NativeSelect
                  label="Bereich/Projekt"
                  required
                  value={
                    splitCostCenters
                      ? SPLIT_COST_CENTERS
                      : (positions[0]?.costCenter2 ?? "")
                  }
                  onChange={(event) =>
                    handleCostCenterChange(event.target.value)
                  }
                  disabled={costCentersLoading || costCenters.length === 0}
                  error={
                    showCostCenterWarning
                      ? (costCentersError ??
                        "Kostenstellen konnten nicht aus Campai geladen werden.")
                      : undefined
                  }
                >
                  {costCenters.length === 0 ? (
                    <option value="">
                      {costCentersLoading
                        ? "Wird geladen"
                        : "Keine Kostenstellen verfügbar"}
                    </option>
                  ) : (
                    <option value={SPLIT_COST_CENTERS}>
                      Je Position wählen
                    </option>
                  )}
                  {costCenters.map((center) => (
                    <option key={center.value} value={center.value}>
                      {center.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </FormStep>

            <FormStep
              number={3}
              title="Positionen"
              action={
                <SegmentedControl
                  value={isNet ? "net" : "gross"}
                  options={[
                    { value: "net", label: "Nettopreise" },
                    { value: "gross", label: "Bruttopreise" },
                  ]}
                  onChange={(next) => setIsNet(next === "net")}
                />
              }
            >
              <PositionsEditor
                positions={positions}
                costCenters={costCenters}
                splitCostCenters={splitCostCenters}
                isNet={isNet}
                totals={totals}
                onUpdate={updatePosition}
                onProductSelect={handleProductSelect}
                onAdd={addPosition}
                onRemove={removePosition}
              />
            </FormStep>

            <FormStep number={4} title={config.dateStepTitle}>
              <div className="flex flex-wrap items-end gap-4">
                <Field
                  label={config.dateLabel}
                  required
                  type="date"
                  className="min-w-[170px] flex-1"
                  value={documentDate}
                  onChange={(event) => setDocumentDate(event.target.value)}
                />
                <div className="flex min-w-0 flex-[2] basis-full flex-wrap items-end gap-2 sm:basis-[370px]">
                  <Field
                    label={config.dueLabel}
                    type="date"
                    className="min-w-[170px] flex-1"
                    value={dueDateInput}
                    onChange={(event) => {
                      setDueDays(null);
                      setCustomDueDate(event.target.value);
                    }}
                  />
                  <SegmentedControl
                    tone="ink"
                    segmentClassName="min-h-0! h-10 whitespace-nowrap py-0"
                    value={dueDays === null ? "" : String(dueDays)}
                    options={DUE_DAY_OPTIONS}
                    onChange={(days) => setDueDays(Number(days))}
                  />
                </div>
              </div>

              {isInvoice ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <NativeSelect
                    label="Zahlungsart"
                    hint={
                      paymentMethodsError
                        ? undefined
                        : paymentMethodsLoading
                          ? "Verfügbare Zahlungsarten werden geladen."
                          : undefined
                    }
                    error={paymentMethodsError ?? undefined}
                    value={paymentMethod}
                    onChange={(event) =>
                      setPaymentMethod(event.target.value as PaymentMethod)
                    }
                    disabled={paymentMethodsLoading || paymentMethods.length === 0}
                  >
                    <option value="">
                      {paymentMethodsLoading
                        ? "Zahlungsarten werden geladen"
                        : paymentMethods.length === 0
                          ? "Keine Zahlungsarten verfügbar"
                          : "Bitte wählen"}
                    </option>
                    {paymentMethods.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </NativeSelect>

                  {paymentMethod === "sepaCreditTransfer" ? (
                    <NativeSelect
                      label="Konto"
                      required
                      hint={
                        bankConnectionsError
                          ? undefined
                          : bankConnectionsLoading
                            ? "Konten werden geladen."
                            : undefined
                      }
                      error={bankConnectionsError ?? undefined}
                      value={selectedCashAccountId}
                      onChange={(event) =>
                        setSelectedCashAccountId(event.target.value)
                      }
                      disabled={
                        bankConnectionsLoading || bankConnections.length === 0
                      }
                    >
                      <option value="">
                        {bankConnectionsLoading
                          ? "Konten werden geladen"
                          : bankConnections.length === 0
                            ? "Keine Konten verfügbar"
                            : "Bitte Konto wählen"}
                      </option>
                      {bankConnections.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.label}
                        </option>
                      ))}
                    </NativeSelect>
                  ) : null}

                  <Choice
                    kind="switch"
                    label="Bereits bar bezahlt"
                    className={`self-start sm:col-start-1 ${paidInCash ? "sm:mt-8" : ""}`}
                    checked={paidInCash}
                    onChange={(event) =>
                      handlePaidInCashChange(event.target.checked)
                    }
                  />
                  {paidInCash ? (
                    <NativeSelect
                      label="Barkasse"
                      required
                      hint={
                        cashRegistersError
                          ? undefined
                          : cashRegistersLoading
                            ? "Barkassen werden geladen."
                            : "Die Zahlung wird mit dieser Kasse auf die Rechnung gebucht."
                      }
                      error={cashRegistersError ?? undefined}
                      value={cashRegisterAccount}
                      onChange={(event) => setCashRegisterAccount(event.target.value)}
                      disabled={cashRegistersLoading || cashRegisters.length === 0}
                    >
                      <option value="">
                        {cashRegistersLoading
                          ? "Barkassen werden geladen"
                          : cashRegisters.length === 0
                            ? "Keine Barkassen verfügbar"
                            : "Bitte Barkasse wählen"}
                      </option>
                      {cashRegisters.map((register) => (
                        <option key={register.account} value={register.account}>
                          {register.name}
                        </option>
                      ))}
                    </NativeSelect>
                  ) : null}
                </div>
              ) : null}
            </FormStep>

            <FormStep
              number={5}
              title="Interne Notiz"
              note={config.noteScope}
            >
              <Textarea
                label="Notiz"
                rows={3}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="z. B. Rabatt mit Vorstand abgesprochen"
              />
              <ReceiptTagField
                value={tags}
                onChange={setTags}
                reservedCount={1}
              />
            </FormStep>
          </div>

          <aside
            aria-label="Vorschau"
            className="min-w-0 @min-[1000px]:sticky @min-[1000px]:top-0"
          >
            <DocumentPreview
              kind={kind}
              recipient={{
                name: debtorName,
                details1,
                details2,
                addressLine,
                zip,
                city,
              }}
              date={documentDate}
              dueDate={dueDate}
              deliveryDate={deliveryDate}
              intro={intro}
              positions={previewPositions}
              totals={totals}
              isNet={isNet}
              paymentMethod={effectivePaymentMethod}
              bankAccount={bankConnections.find(
                (item) => item.value === selectedCashAccountId,
              )}
            />
          </aside>
        </div>

        <div className="mt-8 flex flex-wrap items-end justify-between gap-6 border-t border-foreground pt-6">
          <Choice
            label={<strong>Automatisch an Kunde senden</strong>}
            hint={
              recipientEmail.trim()
                ? `Campai schickt das PDF direkt an ${recipientEmail.trim()}.`
                : "Campai schickt das PDF per Mail an den Kunden."
            }
            checked={sendByMail}
            onChange={(event) => setSendByMail(event.target.checked)}
          />
          <div className="ml-auto flex flex-col items-end gap-3 text-right">
            <div role="status" className="flex flex-col gap-1">
              {errorMessage ? (
                <p className="text-destructive">{errorMessage}</p>
              ) : null}
              {successMessage ? (
                <p className="text-success">{successMessage}</p>
              ) : null}
              {missingHint ? (
                <p className="text-primary">{missingHint}</p>
              ) : null}
            </div>
            <div className="flex flex-wrap justify-end gap-3">
              <Button kind="secondary" size="large" href="/receipts">
                Abbrechen
              </Button>
              <Button
                type="submit"
                kind="emphasis"
                size="large"
                loading={submitting}
                disabled={missingHint !== null}
              >
                {submitting
                  ? `${config.label} wird erstellt…`
                  : `${config.label} erstellen`}
              </Button>
            </div>
          </div>
        </div>
      </form>

      <Dialog
        open={confirmSendOpen}
        title="Per Mail senden?"
        text={`${isInvoice ? "Die Rechnung" : "Das Angebot"} wird angelegt und geht als PDF an ${recipientEmail.trim()}.`}
        confirmLabel="Erstellen und senden"
        cancelLabel="Abbrechen"
        onConfirm={() => void createDocument()}
        onCancel={() => setConfirmSendOpen(false)}
      />
    </BookingPageShell>
  );
}
