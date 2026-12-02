// Mitgliedsanträge — die Schritte in Campai, vom Eingang bis zur Aufnahme.
//
// Schon beim Eingang bekommt die Person einen Campai-Kontakt ohne
// Mitgliedschaft (Typ Adresse, Tag „Mitgliedsantrag"); gibt es ihre
// E-Mail-Adresse dort schon, wird der vorhandene Kontakt genommen. Erst das
// Annehmen macht daraus ein Mitglied, eine Absage setzt „Antrag abgelehnt".
//
// Jeder Schritt speichert sein Ergebnis in `campai`, bevor der nächste
// beginnt. Bricht etwas ab, steht der Fehler in `lastError`, und derselbe
// Klick macht beim ersten offenen Schritt weiter — nichts wird doppelt
// angelegt.
//
// Campai, Speichern und PDF kommen als Abhängigkeiten herein; so lässt sich
// die Reihenfolge ohne Campai testen (workflow.test.ts).
import { contractPlanIds } from "@/lib/campai-registration";

import {
  APPLICANT_TAG,
  COMPLETION_NO_CARD_TEMPLATE_ID,
  COMPLETION_TEMPLATE_ID,
  REJECTED_TAG,
  WELCOME_TEMPLATE_ID,
} from "./config";
import type { ApplicationPatch } from "./store";
import {
  allDone,
  hasAccessCard,
  isOnboarding,
  isUndecided,
  onboardingItems,
  openBeforeCompletion,
  type ApplicationData,
  type ApplicationInvoice,
  type ChecklistStep,
  type ExistingContact,
  type MembershipApplication,
} from "./types";

export type WorkflowCampai = {
  findContactByEmail: (
    email: string,
  ) => Promise<{ contactId: string; existing: ExistingContact } | null>;
  createApplicantContact: (data: ApplicationData) => Promise<string>;
  addContactTags: (contactId: string, tags: string[]) => Promise<void>;
  makeMember: (contactId: string, data: ApplicationData) => Promise<void>;
  sendTextMessage: (contactId: string, subject: string, body: string) => Promise<void>;
  ensureDebtor: (contactId: string) => Promise<number>;
  readMemberNumber: (contactId: string) => Promise<string | null>;
  setMemberDetails: (contactId: string, data: ApplicationData) => Promise<void>;
  setCardNumber: (contactId: string, cardNumber: string) => Promise<void>;
  uploadFile: (bytes: Uint8Array, fileName: string, contentType: string) => Promise<string>;
  addContactDocument: (
    contactId: string,
    name: string,
    resource: string,
    fileName: string,
  ) => Promise<string>;
  createContract: (contactId: string, planId: string, startDay: string) => Promise<string>;
  collectDraft: (contactId: string, contractIds: string[]) => Promise<void>;
  findInvoice: (debtorAccount: number, since: string) => Promise<ApplicationInvoice | null>;
  getInvoice: (invoiceId: string) => Promise<ApplicationInvoice>;
  invoicePdf: (invoice: ApplicationInvoice) => Promise<Uint8Array>;
  completeInvoice: (invoiceId: string, email: string) => Promise<ApplicationInvoice>;
  sendTemplateMessage: (
    contactId: string,
    templateId: string,
    extra?: { fileName: string; resource: string }[],
  ) => Promise<void>;
};

export type WorkflowDeps = {
  campai: WorkflowCampai;
  save: (
    current: MembershipApplication,
    patch: ApplicationPatch,
  ) => Promise<MembershipApplication>;
  applicationPdf: (
    application: MembershipApplication,
  ) => Promise<{ bytes: Uint8Array; fileName: string }>;
  now: () => string;
};

/** Ein Fehler, den die Inbox so anzeigen kann. */
export class WorkflowError extends Error {}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Unbekannter Fehler.";

/**
 * Führt `run` aus und hält einen Fehler am Antrag fest, damit er nach dem
 * Neuladen noch dasteht. Der Fehler geht danach weiter an die Route.
 */
const recordingErrors = async (
  application: MembershipApplication,
  deps: WorkflowDeps,
  run: (save: (patch: ApplicationPatch) => Promise<void>) => Promise<ApplicationPatch>,
) => {
  let current = application;
  const save = async (patch: ApplicationPatch) => {
    current = await deps.save(current, patch);
  };
  try {
    const finalPatch = await run(save);
    return await deps.save(current, { ...finalPatch, lastError: null });
  } catch (error) {
    await deps.save(current, { lastError: messageOf(error) }).catch(() => undefined);
    throw error;
  }
};

/**
 * Der Campai-Kontakt zur Person: der vorhandene mit derselben E-Mail-Adresse
 * oder ein neuer ohne Mitgliedschaft — in beiden Fällen mit Tag
 * „Mitgliedsantrag".
 */
export const applicantContact = async (
  data: ApplicationData,
  campai: WorkflowCampai,
): Promise<{ contactId: string; existingContact?: ExistingContact }> => {
  const found = await campai.findContactByEmail(data.email);
  const contactId = found?.contactId ?? (await campai.createApplicantContact(data));
  await campai.addContactTags(contactId, [APPLICANT_TAG]);
  return found ? { contactId, existingContact: found.existing } : { contactId };
};

/**
 * Beim Eingang: Kontakt anlegen oder finden. Klappt das nicht, holt es das
 * Annehmen bzw. Ablehnen nach.
 */
export const registerApplicant = async (
  application: MembershipApplication,
  deps: WorkflowDeps,
) =>
  application.campai.contactId
    ? application
    : deps.save(application, { campai: await applicantContact(application.data, deps.campai) });

/**
 * Mail an die antragstellende Person über ihren Campai-Kontakt — so steht sie
 * im Verlauf des Kontakts, und Antworten landen im Campai-Posteingang.
 */
export const messageApplicant = async (
  application: MembershipApplication,
  subject: string,
  body: string,
  deps: WorkflowDeps,
) => {
  const registered = await registerApplicant(application, deps);
  await deps.campai.sendTextMessage(requireContact(registered), subject, body);
  return registered;
};

/** Absage: Tag „Antrag abgelehnt" am Kontakt, damit Campai den Antrag kennt. */
export const tagRejection = async (application: MembershipApplication, deps: WorkflowDeps) => {
  const registered = await registerApplicant(application, deps);
  await deps.campai.addContactTags(requireContact(registered), [REJECTED_TAG]);
  return registered;
};

const requireContact = (application: MembershipApplication) => {
  const contactId = application.campai.contactId;
  if (!contactId) throw new WorkflowError("Der Antrag hat noch keinen Campai-Kontakt.");
  return contactId;
};

/**
 * Annehmen: aus dem Kontakt ein Mitglied machen, Debitor, Beitragsfelder,
 * Antrag als Dokument, Verträge und der Rechnungsentwurf. Der Entwurf
 * erscheint in Campai erst später — den holt syncInvoice() ab.
 */
export const acceptApplication = (
  application: MembershipApplication,
  actor: string,
  deps: WorkflowDeps,
  /** Den Vertrag der Zugangskarte mit auf die erste Rechnung nehmen. */
  includeAccess = true,
) => {
  if (!isUndecided(application.status)) {
    throw new WorkflowError("Der Antrag ist schon entschieden.");
  }
  // ensureDebtor stellt immer Überweisung ein; ein Mandat legt es nicht an.
  if (application.data.paymentMethod === "sepaDirectDebit") {
    throw new WorkflowError(
      "Lastschrift kann konglodigital noch nicht in Campai einrichten. Bitte die Zahlungsart auf Überweisung ändern.",
    );
  }

  return recordingErrors(application, deps, async (save) => {
    let current = application;
    const step = async (patch: ApplicationPatch) => {
      await save(patch);
      current = { ...current, campai: { ...current.campai, ...patch.campai } };
    };

    if (!current.campai.contactId) {
      await step({ campai: await applicantContact(current.data, deps.campai) });
    }
    const contactId = requireContact(current);

    // Ab hier ist der Antrag entschieden: Korrekturen gehen nicht mehr.
    if (!current.campai.memberAt) {
      await deps.campai.makeMember(contactId, current.data);
      await step({ campai: { memberAt: deps.now() } });
    }

    if (!current.campai.debtorAccount) {
      const debtorAccount = await deps.campai.ensureDebtor(contactId);
      const memberNumber = await deps.campai.readMemberNumber(contactId);
      await step({ campai: { debtorAccount, ...(memberNumber ? { memberNumber } : {}) } });
    }

    // Vor den Verträgen: der Preis des Jahresbeitrags hängt an diesen Feldern.
    if (!current.campai.detailsSetAt) {
      await deps.campai.setMemberDetails(contactId, current.data);
      await step({ campai: { detailsSetAt: deps.now() } });
    }

    if (!current.campai.documentId) {
      const pdf = await deps.applicationPdf(current);
      const resource = await deps.campai.uploadFile(pdf.bytes, pdf.fileName, "application/pdf");
      const documentId = await deps.campai.addContactDocument(
        contactId,
        `Mitgliedsantrag ${current.number}`,
        resource,
        pdf.fileName,
      );
      // Die Unterschriften stehen jetzt im Dokument in Campai.
      await step({ campai: { documentId }, signatures: null });
    }

    for (const planId of contractPlanIds(current.data)) {
      if (current.campai.contracts?.[planId]) continue;
      const contractId = await deps.campai.createContract(contactId, planId, current.data.entryAt);
      await step({ campai: { contracts: { ...current.campai.contracts, [planId]: contractId } } });
    }

    if (!current.campai.collectedAt) {
      const startedAt = deps.now();
      const contracts = current.campai.contracts ?? {};
      // Der Jahresbeitrag steht immer vorn und immer auf der Rechnung.
      const contractIds = contractPlanIds(current.data).map((planId) => contracts[planId]);
      await deps.campai.collectDraft(contactId, includeAccess ? contractIds : contractIds.slice(0, 1));
      await step({ campai: { collectedAt: startedAt } });
    }

    return { status: "invoice_draft", history: { by: actor, type: "accepted" } };
  });
};

/**
 * Holt den Rechnungsentwurf, sobald Campai ihn angelegt hat, und liefert die
 * Rechnung zum Anzeigen. `null`, solange es (noch) keine gibt.
 */
export const syncInvoice = async (
  application: MembershipApplication,
  deps: WorkflowDeps,
): Promise<{ application: MembershipApplication; invoice: ApplicationInvoice | null }> => {
  const { invoiceId, memberAt, collectedAt, debtorAccount } = application.campai;
  if (invoiceId) {
    const invoice = await deps.campai.getInvoice(invoiceId);
    return { application: await recordPayment(application, invoice, deps), invoice };
  }
  if (application.status !== "invoice_draft" || !collectedAt || !debtorAccount) {
    return { application, invoice: null };
  }
  const invoice = await deps.campai.findInvoice(debtorAccount, memberAt ?? collectedAt);
  if (!invoice) return { application, invoice: null };
  return {
    application: await deps.save(application, { campai: { invoiceId: invoice.id } }),
    invoice,
  };
};

/** Hakt „Überweisung prüfen" ab, sobald Campai die Rechnung als bezahlt führt. */
const recordPayment = async (
  application: MembershipApplication,
  invoice: ApplicationInvoice,
  deps: WorkflowDeps,
) =>
  isOnboarding(application.status) &&
  !application.checklist.payment &&
  !invoice.draft &&
  invoice.paymentStatus === "paid"
    ? deps.save(application, {
        checklist: { payment: { at: invoice.paidAt ?? deps.now(), by: null } },
      })
    : application;

/**
 * Gleicht für die Liste die Zahlungen aller laufenden Aufnahmen mit Campai ab.
 * Ein Fehler bei einem Antrag lässt die anderen unberührt.
 */
export const syncPayments = (
  applications: MembershipApplication[],
  deps: WorkflowDeps,
) =>
  Promise.all(
    applications.map(async (application) => {
      const invoiceId = application.campai.invoiceId;
      if (!isOnboarding(application.status) || !invoiceId || application.checklist.payment) {
        return application;
      }
      try {
        return await recordPayment(application, await deps.campai.getInvoice(invoiceId), deps);
      } catch {
        return application;
      }
    }),
  );

/** Ein Häkchen der Aufnahme setzen oder zurücknehmen. */
export const setChecklistItem = (
  application: MembershipApplication,
  step: ChecklistStep,
  done: boolean,
  actor: string,
  deps: WorkflowDeps,
  cardNumber?: string,
) => {
  if (!isOnboarding(application.status)) {
    throw new WorkflowError("Abhaken geht nur während der Aufnahme.");
  }
  if (!onboardingItems(application).some((item) => item.key === step)) {
    throw new WorkflowError("Diesen Schritt gibt es bei diesem Antrag nicht.");
  }
  const number = cardNumber?.trim() ?? "";
  if (step === "card" && done && !number) {
    throw new WorkflowError("Bitte die Kartennummer eintragen.");
  }
  const completionSent = Boolean(application.campai.completionSentAt);
  if (step === "cardHandedOut" && done && !completionSent) {
    throw new WorkflowError("Die Karte wird nach der zweiten Willkommensmail ausgegeben.");
  }
  if (step !== "cardHandedOut" && completionSent) {
    throw new WorkflowError("Die zweite Willkommensmail ist schon raus.");
  }
  const entry = done
    ? { at: deps.now(), by: actor, ...(step === "card" ? { cardNumber: number } : {}) }
    : null;
  // Ist die Karte der letzte offene Punkt, ist die Aufnahme damit fertig.
  const finished =
    entry &&
    allDone({ ...application, checklist: { ...application.checklist, [step]: entry } });
  const patch: ApplicationPatch = {
    checklist: { [step]: entry },
    ...(finished
      ? { status: "completed" as const, history: { by: actor, type: "completed" as const } }
      : {}),
  };
  if (step !== "card") return deps.save(application, patch);

  // Die Kartennummer steht auch in Campai (Zusatzfeld „Kartennummer“);
  // zurückgenommen wird sie dort wieder geleert.
  return recordingErrors(application, deps, async () => {
    await deps.campai.setCardNumber(requireContact(application), done ? number : "");
    return patch;
  });
};

/**
 * Rechnung freigeben und Willkommensmail schicken: Entwurf abschließen (ohne
 * Campai-Versand), PDF holen und mit der Vorlage „Willkommen (Teil 1/2)"
 * über Campai verschicken.
 */
export const releaseInvoice = (
  application: MembershipApplication,
  actor: string,
  deps: WorkflowDeps,
  /** Willkommensmail ohne Rechnung; der Entwurf bleibt in Campai liegen. */
  withoutInvoice = false,
) => {
  if (application.status !== "invoice_draft") {
    throw new WorkflowError("Die Rechnung ist schon freigegeben.");
  }

  return recordingErrors(application, deps, async (save) => {
    const contactId = requireContact(application);
    const attachments: { fileName: string; resource: string }[] = [];

    if (!withoutInvoice) {
      const invoiceId = application.campai.invoiceId;
      if (!invoiceId) {
        throw new WorkflowError(
          "Campai legt die Rechnung noch an. Bitte später noch einmal versuchen.",
        );
      }
      let invoice = await deps.campai.getInvoice(invoiceId);
      if (invoice.draft) {
        invoice = await deps.campai.completeInvoice(invoiceId, application.data.email);
      }
      if (!application.campai.invoiceNumber && invoice.number) {
        await save({ campai: { invoiceNumber: invoice.number } });
      }
      // Eine hochgeladene Datei taugt für genau eine Nachricht — bei jedem
      // Versuch neu hochladen.
      const resource = await deps.campai.uploadFile(
        await deps.campai.invoicePdf(invoice),
        invoice.fileName,
        "application/pdf",
      );
      attachments.push({ fileName: invoice.fileName, resource });
    }

    await deps.campai.sendTemplateMessage(contactId, WELCOME_TEMPLATE_ID, attachments);
    return {
      status: "welcomed",
      campai: {
        welcomeSentAt: deps.now(),
        ...(withoutInvoice ? { welcomeWithoutInvoice: true } : {}),
      },
      history: {
        by: actor,
        type: "invoice_released",
        ...(withoutInvoice ? { text: "ohne Rechnung" } : {}),
      },
    };
  });
};

/**
 * Alles bis hierhin abgehakt: Vorlage „Willkommen (Teil 2/2)". Ist danach
 * nichts mehr offen, ist es ein Mitglied — sonst erst, wenn die Karte
 * ausgegeben ist (setChecklistItem).
 */
export const completeMembership = (
  application: MembershipApplication,
  actor: string,
  deps: WorkflowDeps,
) => {
  if (application.status !== "welcomed") {
    throw new WorkflowError("Erst die Rechnung freigeben und die Willkommensmail schicken.");
  }
  if (application.campai.completionSentAt) {
    throw new WorkflowError("Die zweite Willkommensmail ist schon raus.");
  }
  const open = openBeforeCompletion(application);
  if (open.length > 0) {
    throw new WorkflowError(`Noch offen: ${open.map((item) => item.short).join(", ")}.`);
  }

  return recordingErrors(application, deps, async () => {
    // Ohne Zugangskarte fällt die Einladung zum Abholen und Roseguarden weg.
    await deps.campai.sendTemplateMessage(
      requireContact(application),
      hasAccessCard(application.data) ? COMPLETION_TEMPLATE_ID : COMPLETION_NO_CARD_TEMPLATE_ID,
    );
    const campai = { completionSentAt: deps.now() };
    return allDone({ ...application, campai: { ...application.campai, ...campai } })
      ? { status: "completed", campai, history: { by: actor, type: "completed" } }
      : { campai, history: { by: actor, type: "completion_sent" } };
  });
};
