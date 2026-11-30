"use client";

// Live-Vorschau: das A4-Blatt, wie Campai es druckt. Aufbau, Texte und Summen
// folgen Campais Vorlagen, damit hier nichts steht, was auf dem PDF fehlt.
//
// Das Blatt ist in Punkt gezeichnet (595 × 842) und wird als Ganzes auf die
// Spaltenbreite skaliert. Die Schriftgrößen gehören deshalb zum Druckbild,
// nicht zur UI-Skala; aus demselben Grund bleibt es auch im Dunkelmodus weiß.
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import Divider from "@/components/knglmrt/Divider";
import Face from "@/components/knglmrt/Face";
import type { CampaiPaymentMethodType } from "@/lib/campai-payment-methods";
import {
  formatEuro,
  formatIsoDate,
  offerValidityNote,
  type SalesDocumentKind,
  type SalesTaxRate,
  type SalesTotals,
} from "@/lib/sales-document";

const SHEET_WIDTH = 595;
const INK = "#000";

export type PreviewPosition = {
  id: string;
  description: string;
  unit: string;
  quantity: number | null;
  unitAmount: number | null;
  taxRate: SalesTaxRate;
};

export type DocumentPreviewProps = {
  kind: SalesDocumentKind;
  recipient: {
    name: string;
    details1: string;
    details2: string;
    addressLine: string;
    zip: string;
    city: string;
  };
  date: string;
  dueDate: string;
  deliveryDate: string;
  intro: string;
  positions: PreviewPosition[];
  totals: SalesTotals;
  isNet: boolean;
  paymentMethod: CampaiPaymentMethodType | "";
  bankAccount?: { iban?: string; bic?: string; bankName?: string };
};

const formatIban = (iban: string) =>
  iban.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ");

export default function DocumentPreview({
  kind,
  recipient,
  date,
  dueDate,
  deliveryDate,
  intro,
  positions,
  totals,
  isNet,
  paymentMethod,
  bankAccount,
}: DocumentPreviewProps) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.6);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) {
        setScale(entry.contentRect.width / SHEET_WIDTH);
      }
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  const isOffer = kind === "offer";
  const meta: [string, string][] = isOffer
    ? [
        ["Angebotsnummer", "Entwurf"],
        ["Datum", formatIsoDate(date)],
      ]
    : [
        ["Rechnungsnummer", "Entwurf"],
        ["Rechnungsdatum", formatIsoDate(date)],
        ["Zahlung bis", formatIsoDate(dueDate)],
        ...(deliveryDate
          ? [["Servicedatum", formatIsoDate(deliveryDate)] as [string, string]]
          : []),
      ];

  // Netto: erst Netto, dann Steuer, dann Gesamt. Brutto: erst Gesamt, darunter
  // die enthaltene Steuer.
  const totalRows: { label: string; amount: number; strong?: boolean }[] = isNet
    ? [
        { label: "Gesamt netto", amount: totals.net, strong: true },
        ...totals.taxes.map((tax) => ({
          label: `${tax.rate}% Umsatzsteuer`,
          amount: tax.amount,
        })),
        { label: "Gesamtbetrag", amount: totals.gross, strong: true },
      ]
    : [
        { label: "Gesamtbetrag", amount: totals.gross, strong: true },
        ...totals.taxes.map((tax) => ({
          label: `Enthaltene Steuer ${tax.rate}%`,
          amount: tax.amount,
        })),
      ];

  return (
    <div className="bg-muted p-4">
      <div ref={frameRef} className="w-full overflow-hidden">
        <div
          className="relative flex min-h-[842px] flex-col overflow-hidden bg-white font-[family-name:var(--font-wide)] text-[10px] leading-[12px]"
          style={{ width: SHEET_WIDTH, zoom: scale, color: INK }}
        >
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 top-[398px] bg-[var(--knglmrt-paper-pink)]"
          />
          <div
            aria-hidden="true"
            className="knglmrt-terrazzo-grob-rosa h-[19px] flex-none"
          />

          <div className="relative flex flex-none gap-4 pl-[71px] pr-[31px] pt-[10px]">
            <div className="flex min-w-0 flex-1 flex-col text-right">
              <span className="text-[14px] font-semibold leading-[15px]">
                Keine Sorge,
                <br />
                wir möchten nur Ihr Geld
              </span>
              <span className="pt-[5px] text-[13px] italic leading-[16px]">
                ...für den guten Zweck.
              </span>
              <Divider number={5} height={8} color={INK} className="mt-[10px]" />
            </div>
            <span
              aria-hidden="true"
              className="flex w-[75px] flex-none flex-col items-center gap-[3px]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/branding/logo/KNGLMRT_Bildmarke.svg"
                alt=""
                className="h-[50px] w-auto"
              />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/branding/logo/KNGLMRT_Wortmarke.svg"
                alt=""
                className="h-auto w-full"
              />
            </span>
          </div>

          <div className="relative flex-none pl-[71px] pt-[26px] text-[7px] leading-[9px]">
            Konglomerat e.V., Jagdweg 1-3, 01159 Dresden
          </div>

          <div className="relative flex flex-none items-end justify-between gap-4 pl-[71px] pr-[28px] pt-[22px]">
            <div className="flex min-h-[48px] min-w-0 flex-col break-words">
              {recipient.name.trim() ? (
                <span>{recipient.name}</span>
              ) : (
                <Placeholder>Name des Kunden</Placeholder>
              )}
              {recipient.details1.trim() ? <span>{recipient.details1}</span> : null}
              {recipient.details2.trim() ? <span>{recipient.details2}</span> : null}
              {recipient.addressLine.trim() ? (
                <span>{recipient.addressLine}</span>
              ) : (
                <Placeholder>Straße</Placeholder>
              )}
              {recipient.zip.trim() || recipient.city.trim() ? (
                <span>{`${recipient.zip} ${recipient.city}`.trim()}</span>
              ) : (
                <Placeholder>PLZ und Stadt</Placeholder>
              )}
            </div>
            <div className="grid flex-none grid-cols-[auto_auto] gap-x-[14px]">
              {meta.map(([label, value]) => (
                <span key={label} className="contents">
                  <span className="font-[family-name:var(--font-core)] text-[9px]">
                    {label}
                  </span>
                  <span className="font-[family-name:var(--font-num)]">
                    {value || "—"}
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div className="relative flex-none pb-[12px] pl-[71px] pt-[18px] text-[20px] font-medium uppercase leading-[24px] text-[var(--knglmrt-pink-100)]">
            {isOffer ? "Angebot" : "Rechnung"}
          </div>

          <div className="relative ml-[71px] mr-[28px] flex-none border-[3px] border-solid border-[var(--knglmrt-paper-pink)] bg-white px-[9px] pb-[16px] pt-[9px]">
            <p className="m-0 whitespace-pre-line break-words">
              {intro.trim() || (
                <Placeholder>Worum es geht – kurz beschrieben</Placeholder>
              )}
            </p>

            <table className="mt-[9px] w-full border-collapse text-left font-[family-name:var(--font-core)] leading-[12px] [&_td]:px-[5px] [&_td]:py-[3px] [&_td]:align-top [&_th]:px-[5px] [&_th]:pb-[4px] [&_th]:font-bold">
              <thead>
                <tr className="border-b-[0.5px] border-solid border-black">
                  <th>Pos.</th>
                  <th className="w-full">Bezeichnung</th>
                  <th className="text-right">Menge</th>
                  <th>{isOffer ? "Einheit" : "ME"}</th>
                  <th className="text-right">Einzel</th>
                  <th className="text-right">Steuer</th>
                  <th className="text-right">Gesamt</th>
                </tr>
              </thead>
              <tbody>
                {positions.map((position, index) => (
                  <tr key={position.id}>
                    <td>{index + 1}</td>
                    <td className="max-w-0 break-words">
                      {position.description.trim() || (
                        <Placeholder>Bezeichnung</Placeholder>
                      )}
                    </td>
                    <NumberCell>
                      {position.quantity?.toLocaleString("de-DE") ?? "–"}
                    </NumberCell>
                    <td className="whitespace-nowrap">{position.unit}</td>
                    <NumberCell>
                      {position.unitAmount === null
                        ? "–"
                        : formatEuro(position.unitAmount)}
                    </NumberCell>
                    <NumberCell>
                      {position.taxRate === "0" ? "" : `${position.taxRate}%`}
                    </NumberCell>
                    <NumberCell>
                      {position.quantity === null || position.unitAmount === null
                        ? "–"
                        : formatEuro(
                            Math.round(position.quantity * position.unitAmount),
                          )}
                    </NumberCell>
                  </tr>
                ))}
                {positions.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <Placeholder>Noch keine Positionen</Placeholder>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>

            <div className="ml-auto mt-[6px] grid w-[190px] grid-cols-[1fr_auto] gap-x-[8px] gap-y-[5px] bg-[var(--knglmrt-paper-grey)] px-[5px] py-[4px]">
              {totalRows.map((row) => (
                <span key={row.label} className="contents">
                  <span className="font-[family-name:var(--font-core)] text-[9px]">
                    {row.label}
                  </span>
                  <span
                    className={`text-right font-[family-name:var(--font-num)] tabular-nums ${row.strong ? "font-bold" : ""}`}
                  >
                    {formatEuro(row.amount)}
                  </span>
                </span>
              ))}
            </div>

            <Closing
              isOffer={isOffer}
              amount={formatEuro(totals.gross)}
              dueDate={dueDate}
              paymentMethod={paymentMethod}
              bankAccount={bankAccount}
            />
          </div>

          <div className="relative mt-auto flex-none pt-[32px]">
            <div className="flex items-center gap-[4px] pl-[155px]">
              <span aria-hidden="true" className="-my-[14px]">
                <Face number={2} size={76} color={INK} flip />
              </span>
              <div className="font-[family-name:var(--font-core)] text-[12px] leading-[18px]">
                <span className="font-bold uppercase">Vielen Dank</span>
                <br />
                sagen die vielen Gesichter des Konglomerat e.V.
              </div>
            </div>
            <div className="pl-[71px] pr-[28px] pt-[18px]">
              <Divider number={2} height={7} color={INK} />
            </div>
            <div className="flex justify-between gap-4 pb-[18px] pl-[71px] pr-[28px] pt-[10px] font-[family-name:var(--font-core)] text-[8px] leading-[13px]">
              <FooterColumn title="Kontakt">
                Konglomerat e.V.
                <br />
                Jagdweg 1-3, 01159 Dresden
                <br />
                vorstand@konglomerat.org
              </FooterColumn>
              <FooterColumn title="Bankverbindung">
                Skatbank Altenburg
                <br />
                Konglomerat e.V.
                <br />
                IBAN: DE46 8306 5408 0104 7788 12
              </FooterColumn>
              <FooterColumn title="Nummern">
                Vereinsreg. AG Dresden: 5771
                <br />
                Steuer: 203/140/18533
                <br />
                UStID: DE318655778
              </FooterColumn>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// Was Campai unter die Summen setzt. Ohne Zahlungsart und bei Lastschrift
// druckt die Vorlage dort nichts.
function Closing({
  isOffer,
  amount,
  dueDate,
  paymentMethod,
  bankAccount,
}: {
  isOffer: boolean;
  amount: string;
  dueDate: string;
} & Pick<DocumentPreviewProps, "paymentMethod" | "bankAccount">) {
  const due = <b>{formatIsoDate(dueDate)}</b>;

  if (isOffer) {
    return <p className="m-0 pt-[14px]">{offerValidityNote(dueDate)}</p>;
  }
  if (paymentMethod === "cash") {
    return (
      <p className="m-0 pt-[10px]">
        Der fällige Betrag von <b>{amount}</b> wird bis zum {due} in Bar
        beglichen
      </p>
    );
  }
  if (paymentMethod === "online") {
    return (
      <p className="m-0 pt-[10px]">
        Bitte bezahle den Betrag von <b>{amount}</b> bis spätestens {due}{" "}
        online.
      </p>
    );
  }
  if (paymentMethod === "sepaCreditTransfer") {
    return (
      <div className="flex items-start justify-between gap-[20px] pt-[10px]">
        <div className="flex flex-col gap-[8px]">
          <p className="m-0">
            Bitte überweise den fälligen Betrag von <b>{amount}</b> bis zum{" "}
            {due} mit dem Verwendungszweck{" "}
            <Placeholder>(vergibt Campai)</Placeholder> auf unser Konto
            {bankAccount?.bankName ? ` bei der ${bankAccount.bankName}` : ""}:
          </p>
          {bankAccount?.iban ? (
            <p className="m-0">
              IBAN: <b>{formatIban(bankAccount.iban)}</b>
              {bankAccount.bic ? ` BIC: ${bankAccount.bic}` : ""}
            </p>
          ) : (
            <Placeholder>Konto noch nicht gewählt</Placeholder>
          )}
          <p className="m-0">
            Oder scanne den Girocode auf der rechten Seite mit deiner
            Banking-App.
          </p>
        </div>
        <span className="flex size-[62px] flex-none items-center justify-center border-[0.5px] border-dashed border-[var(--knglmrt-dark-60)] text-center text-[8px] leading-[10px] text-[var(--knglmrt-dark-60)]">
          Girocode
        </span>
      </div>
    );
  }
  return null;
}

// Noch offen — grau, damit es niemand für fertigen Text hält.
function Placeholder({ children }: { children: ReactNode }) {
  return <span className="text-[var(--knglmrt-dark-60)]">{children}</span>;
}

function NumberCell({ children }: { children: ReactNode }) {
  return (
    <td className="whitespace-nowrap text-right font-[family-name:var(--font-num)] tabular-nums">
      {children}
    </td>
  );
}

function FooterColumn({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div>
      <span className="font-bold">{title}</span>
      <br />
      {children}
    </div>
  );
}
