// Wartelisten-Mails: Sobald ein Produkt bestellbar ist, bekommt jede wartende
// Person eine Mail. Geprüft wird, wenn im CMS ein Produkt gespeichert oder eine
// Bestellung storniert wird (requestWaitlistCheck). Eine stündliche Prüfung
// (src/instrumentation.ts) fängt auf, was dabei durchrutscht: abgelaufene
// PayPal-Bestellungen, verpasste Meldungen und fehlgeschlagene Mails.
import "server-only";

import { isSmtpConfigured } from "@/lib/smtp-mail";

import { mailWaitlistAvailable } from "./mails";
import { siteUrl } from "./orders";
import { loadShopProductsFresh } from "./products";
import {
  claimWaitlistEntry,
  listPendingWaitlistForProduct,
  listPendingWaitlistProductIds,
  releaseWaitlistEntry,
} from "./store";
import { isPurchasable, type ShopProduct } from "./types";

const CHECK_INTERVAL_MS = 60 * 60_000;
const FIRST_CHECK_MS = 30_000;
/** Das CMS meldet sich, bevor seine Änderung endgültig gespeichert ist. */
const REQUEST_DELAY_MS = 5_000;
/** So viel Abstand liegt mindestens zwischen angestoßenen Prüfungen. */
const REQUEST_GAP_MS = 15_000;
/**
 * Nach einem Fehler erst später wieder, z. B. bei einer falschen Adresse.
 * Knapp unter einer Stunde, damit die nächste stündliche Prüfung es versucht.
 */
const RETRY_AFTER_MS = 50 * 60_000;

type WaitlistState = {
  started: boolean;
  running: boolean;
  lastRunAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  retryAt: Map<string, number>;
};

// Next lädt dieses Modul für den Serverstart und die API-Routen womöglich
// getrennt. Den Stand teilen sich alle über globalThis.
const holder = globalThis as typeof globalThis & { __shopWaitlist?: WaitlistState };
const state = (holder.__shopWaitlist ??= {
  started: false,
  running: false,
  lastRunAt: 0,
  timer: null,
  retryAt: new Map(),
});

/** Verschickt die offenen Mails eines Produkts, je Eintrag höchstens eine. */
export const notifyWaitlist = async (
  product: ShopProduct,
  { respectRetry = false }: { respectRetry?: boolean } = {},
) => {
  let sent = 0;
  let failed = 0;
  for (const entry of await listPendingWaitlistForProduct(product.id)) {
    if (respectRetry && (state.retryAt.get(entry.id) ?? 0) > Date.now()) continue;
    let claimedAt: string | null = null;
    try {
      claimedAt = await claimWaitlistEntry(entry.id);
      if (!claimedAt) continue;
      await mailWaitlistAvailable(
        entry,
        product,
        `${siteUrl()}/shop/${product.slug}`,
      );
      state.retryAt.delete(entry.id);
      sent += 1;
    } catch (error) {
      failed += 1;
      state.retryAt.set(entry.id, Date.now() + RETRY_AFTER_MS);
      console.error(`[shop] Warteliste-Mail an ${entry.id} fehlgeschlagen`, error);
      if (claimedAt) {
        await releaseWaitlistEntry(entry.id, claimedAt).catch((releaseError) =>
          console.error(`[shop] Wartelisten-Eintrag ${entry.id} nicht freigegeben`, releaseError),
        );
      }
    }
  }
  return { sent, failed };
};

/** Ein Durchlauf über alle bestellbaren Produkte mit Warteliste. */
export const notifyAvailableWaitlists = async () => {
  const total = { sent: 0, failed: 0 };
  const waiting = await listPendingWaitlistProductIds();
  if (waiting.size === 0) return total;
  for (const product of await loadShopProductsFresh()) {
    if (!waiting.has(product.id) || !isPurchasable(product)) continue;
    const result = await notifyWaitlist(product, { respectRetry: true });
    total.sent += result.sent;
    total.failed += result.failed;
  }
  return total;
};

const runCheck = async () => {
  // Läuft schon eine Prüfung, kommt danach noch eine: Sie könnte den neuen
  // Stand verpasst haben.
  if (state.running) {
    requestWaitlistCheck();
    return;
  }
  state.running = true;
  try {
    const { sent, failed } = await notifyAvailableWaitlists();
    if (sent || failed) {
      console.info(`[shop] Warteliste: ${sent} Mails verschickt, ${failed} fehlgeschlagen.`);
    }
  } catch (error) {
    console.error("[shop] Warteliste konnte nicht geprüft werden", error);
  } finally {
    state.running = false;
    state.lastRunAt = Date.now();
  }
};

/**
 * Stößt eine Prüfung in ein paar Sekunden an. Mehrere Aufrufe werden zu einer
 * Prüfung zusammengefasst, deshalb darf auch die öffentliche Route das nutzen.
 */
export const requestWaitlistCheck = () => {
  if (state.timer || !isSmtpConfigured()) return;
  const delay = Math.max(REQUEST_DELAY_MS, state.lastRunAt + REQUEST_GAP_MS - Date.now());
  state.timer = setTimeout(() => {
    state.timer = null;
    void runCheck();
  }, delay);
  state.timer.unref();
};

export const startWaitlistNotifier = () => {
  if (state.started) return;
  if (!isSmtpConfigured()) {
    console.warn("[shop] Keine Wartelisten-Mails: SMTP ist nicht eingerichtet.");
    return;
  }
  state.started = true;
  setTimeout(runCheck, FIRST_CHECK_MS).unref();
  setInterval(runCheck, CHECK_INTERVAL_MS).unref();
  console.info("[shop] Automatische Wartelisten-Mails sind an.");
};
