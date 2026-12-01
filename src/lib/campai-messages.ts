// Nachrichten an einen Kontakt über `crm/mailings/messages/send` (ersetzt seit
// dem Campai-Update vom 2026-12-01 `crm/contacts/sendMessage`).
//
// - Ohne `selection.ids` ginge die Nachricht an alle Kontakte. Deshalb baut
//   nur diese Funktion den Rumpf, und sie verlangt eine gültige Kontakt-ID.
// - Campai liest den Text als Markdown: Absätze und Zeilenumbrüche bleiben.
// - Klick- und Öffnungs-Tracking ist bei Campai voreingestellt an, hier aus.
// - `replyTo` bleibt leer wie in Campais Oberfläche: Mit der eigenen
//   Posteingangsadresse (office@portal…) verwirft Campai die Mail still.

export const CAMPAI_SEND_MESSAGE_PATH = "crm/mailings/messages/send";

export const buildCampaiMessage = ({
  contactId,
  subject,
  text = "",
  templateContents = null,
  contactType = null,
  attachments = [],
}: {
  contactId: string;
  subject: string;
  text?: string;
  templateContents?: unknown;
  contactType?: string | null;
  attachments?: { fileName: string; resource: string }[];
}) => {
  if (!/^[a-f0-9]{24}$/i.test(contactId)) {
    throw new Error("Nachricht ohne gültige Campai-Kontakt-ID.");
  }
  return {
    contactType,
    textContent: { de: text, en: text },
    email: {
      subject: { de: subject, en: subject },
      replyTo: "",
      sendToAlternativeCommunications: false,
      tracking: false,
      attachments,
    },
    templateContents,
    letter: null,
    recipients: { source: "contacts", selection: { ids: [contactId] } },
  };
};
