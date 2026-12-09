// Campai verlangt bei Überweisung (seit Ende 2026) referenceId, epcQRData und
// sepaMsgId; fehlen sie, lehnt receipts/invoice die Rechnung mit
// „Muss ausgefüllt werden“ ab. Den QR-Code erzeugt Campai selbst.
export const createSepaReferenceId = () =>
  String(Date.now() % 10_000_000).padStart(7, "0");

export const sepaCreditTransferPayment = (cashAccount: string) => ({
  cashAccount,
  referenceId: createSepaReferenceId(),
  epcQRData: "",
  sepaMsgId: null,
});
