import type { ReactNode } from "react";

import SubPageTitle from "@/app/[lang]/admin/SubPageTitle";

type ReceiptsPageHeaderProps = {
  title: string;
  description?: string;
  helperText?: string;
  /** Steht rechts neben dem Titel. */
  actions?: ReactNode;
};

export default function ReceiptsPageHeader({
  title,
  description,
  helperText,
  actions,
}: ReceiptsPageHeaderProps) {
  return (
    <div className="space-y-2">
      {/* Buchungsformulare öffnet man aus der Übersicht wie aus einem
          Werkbereich — „Zurück" soll dorthin, woher man kam. */}
      <SubPageTitle
        ressort="buchhaltung"
        title={title}
        subTitle={description}
        customActions={actions}
        preferHistory
      />
      {helperText ? (
        <p className="text-muted-foreground">{helperText}</p>
      ) : null}
    </div>
  );
}
