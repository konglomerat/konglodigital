// Rückerstattung — das eine Formular für alle, wie der Ehrenamtsbonus unter
// /account. Die Verwaltung verlinkt hierher, statt eine eigene Variante zu
// führen. Was jemand darf, entscheidet ein Rechte-Schalter, kein zweites
// Formular: mit Buchhaltungsrecht lässt sich zusätzlich ein anderer
// Empfänger wählen, die API prüft das noch einmal.
import type { Metadata } from "next";

import Button from "@/components/knglmrt/Button";
import PageTitle from "@/app/[lang]/components/PageTitle";
import { canAnywhere } from "@/lib/access/access";
import { fetchCampaiContactCreditor } from "@/lib/campai-contact-profile";
import { getReceiptCreatorName } from "@/lib/campai-receipt-notes";
import {
  getServerAccess,
  getServerMemberProfile,
  getServerSession,
} from "@/lib/server-session";

import ReimbursementForm from "./ReimbursementForm";

export const metadata: Metadata = {
  title: "Rückerstattung einreichen",
};

export const dynamic = "force-dynamic";

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

export default async function ReimbursementPage() {
  const { user } = await getServerSession();

  if (!user) {
    return (
      <div className="flex flex-col gap-6">
        <PageTitle
          backLink={{ href: "/account", label: "Zurück" }}
          title="Rückerstattung einreichen"
        />
        <section className="knglmrt-border bg-card p-[18px]">
          <h2 className="mb-1">Anmeldung erforderlich</h2>
          <p className="mb-4 text-muted-foreground">
            Bitte melde dich an, um eine Rückerstattung einzureichen.
          </p>
          <Button
            size="small"
            href="/login?redirectedFrom=/account/reimbursement"
            kind="primary"
          >
            Anmelden
          </Button>
        </section>
      </div>
    );
  }

  const [memberProfile, access] = await Promise.all([
    getServerMemberProfile(),
    getServerAccess(),
  ]);
  // Fehlt der Kreditor oder antwortet Campai nicht, gibt man Name und IBAN
  // von Hand an — das Formular bleibt benutzbar.
  const ownCreditor = await fetchCampaiContactCreditor(
    memberProfile?.campaiContactId,
  ).catch(() => null);

  // Vorbelegt mit dem Namen aus dem Profil; die Kontoinhaber*in kann
  // trotzdem jemand anderes sein, deshalb bleibt das Feld editierbar.
  const metadata = user.user_metadata ?? {};
  const defaultName =
    text(memberProfile?.campaiName) ||
    text(metadata.campai_name) ||
    [text(metadata.first_name), text(metadata.last_name)]
      .filter(Boolean)
      .join(" ");

  return (
    <ReimbursementForm
      creatorName={getReceiptCreatorName(user, memberProfile)}
      defaultName={defaultName}
      ownCreditor={ownCreditor}
      canChooseRecipient={canAnywhere(access, "receipts.edit")}
    />
  );
}
