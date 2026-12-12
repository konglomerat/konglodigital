// Unbezahlte Vorkasse-Bestellungen. Sie verfallen nicht wie PayPal nach zwei
// Stunden, halten ihren Bestand aber fest — ohne diese Prüfung für immer.
//
// Einen Tag nach dem Zahlungsziel (VORKASSE_REMINDER_AFTER_DAYS) bekommt die
// Kundschaft eine Erinnerung mit Nachfrist (VORKASSE_GRACE_DAYS). Ist die um
// und Campai meldet noch einen offenen Betrag, wird storniert: Bestand und
// Gutschein sind wieder frei, Kundschaft und Verein bekommen Bescheid. Ohne
// Campai-Rechnung oder ohne Antwort von Campai storniert nichts automatisch;
// die Verwaltung zeigt solche Bestellungen als „überfällig“.
//
// Läuft stündlich (src/instrumentation.ts). Mehrere Server sind kein Problem:
// Erinnerung und Storno gehen nur an den, der den Status wechselt.
import "server-only";

import { isSmtpConfigured } from "@/lib/smtp-mail";

import { loadShopInvoiceAmountLeft } from "./campai";
import { VORKASSE_GRACE_DAYS, VORKASSE_REMINDER_AFTER_DAYS } from "./config";
import { mailOrderCancelled, mailPaymentReminder, mailShopTeam } from "./mails";
import { describeOrderForTeam, orderUrl, reconcileVorkasseOrders } from "./orders";
import {
  claimPaymentReminder,
  historyEntry,
  listAwaitingVorkasseOrders,
  releasePaymentReminder,
  updateOrder,
} from "./store";
import type { ShopOrder } from "./types";
import { requestWaitlistCheck } from "./waitlist";

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_CHECK_MS = 3 * 60 * 1000;
const CHECK_INTERVAL_MS = 60 * 60 * 1000;

/** Bis wann nach einer Erinnerung noch gezahlt werden kann. */
export const reminderDeadline = (remindedAt: string) =>
  new Date(new Date(remindedAt).getTime() + VORKASSE_GRACE_DAYS * DAY_MS);

const remind = async (order: ShopOrder) => {
  const claimed = await claimPaymentReminder(order.id);
  if (!claimed?.paymentRemindedAt) return false;
  const deadline = reminderDeadline(claimed.paymentRemindedAt);
  try {
    await mailPaymentReminder(claimed, orderUrl(claimed), deadline);
  } catch (error) {
    console.error(`[shop] Zahlungserinnerung ${order.number} nicht verschickt`, error);
    await releasePaymentReminder(order.id, claimed.paymentRemindedAt).catch(() => null);
    return false;
  }
  await updateOrder(order.id, {}, {
    history: historyEntry(
      `Zahlungserinnerung verschickt, Nachfrist bis ${deadline.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" })}`,
    ),
  }).catch(() => null);
  return true;
};

const cancelUnpaid = async (order: ShopOrder) => {
  if (!order.campai.invoiceId) return false;
  // Unmittelbar vor dem Storno noch einmal fragen: Ist die Überweisung
  // inzwischen da, gewinnt sie. Ohne Antwort wird nichts storniert.
  const left = await loadShopInvoiceAmountLeft(order.campai.invoiceId).catch(() => null);
  if (left === null || left <= 0) return false;

  const cancelled = await updateOrder(
    order.id,
    { status: "cancelled" },
    {
      history: historyEntry("Automatisch storniert: Nachfrist ohne Zahlung abgelaufen"),
      onlyIfStatus: ["awaiting_payment"],
    },
  );
  if (!cancelled) return false;

  await mailOrderCancelled(cancelled, orderUrl(cancelled), "unpaid").catch((error) =>
    console.error(`[shop] Stornomail ${cancelled.number} nicht verschickt`, error),
  );
  await mailShopTeam(
    `Shop: ${cancelled.number} storniert (Vorkasse nicht bezahlt)`,
    [
      "Die Nachfrist nach der Zahlungserinnerung ist abgelaufen, Campai meldet die Rechnung als offen. Die Bestellung ist storniert, ihr Bestand wieder frei.",
      `Bitte die Campai-Rechnung ${cancelled.campai.invoiceNumber ?? cancelled.campai.invoiceId} stornieren.`,
      describeOrderForTeam(cancelled),
    ].join("\n\n"),
  ).catch(() => null);
  return true;
};

/** Erinnert und storniert, was fällig ist. Gibt die Zahl der Aktionen zurück. */
export const processOverdueVorkasseOrders = async (now = Date.now()) => {
  // Zuerst bezahlte Bestellungen als bezahlt markieren — wer gezahlt hat,
  // soll weder Erinnerung noch Storno bekommen.
  await reconcileVorkasseOrders();
  const open = await listAwaitingVorkasseOrders();
  let reminded = 0;
  let cancelled = 0;
  for (const order of open) {
    const age = now - new Date(order.createdAt).getTime();
    try {
      if (!order.paymentRemindedAt) {
        if (age >= VORKASSE_REMINDER_AFTER_DAYS * DAY_MS && (await remind(order))) reminded += 1;
      } else if (now >= reminderDeadline(order.paymentRemindedAt).getTime()) {
        if (await cancelUnpaid(order)) cancelled += 1;
      }
    } catch (error) {
      console.error(`[shop] Überfällige Vorkasse ${order.number} nicht bearbeitet`, error);
    }
  }
  if (cancelled > 0) requestWaitlistCheck();
  return { reminded, cancelled };
};

const state = { started: false, running: false };

const runCheck = async () => {
  if (state.running) return;
  state.running = true;
  try {
    const { reminded, cancelled } = await processOverdueVorkasseOrders();
    if (reminded || cancelled) {
      console.info(`[shop] Vorkasse: ${reminded} Erinnerungen, ${cancelled} Stornos.`);
    }
  } catch (error) {
    console.error("[shop] Überfällige Vorkasse konnte nicht geprüft werden", error);
  } finally {
    state.running = false;
  }
};

export const startOverdueVorkasseWatcher = () => {
  if (state.started) return;
  if (!isSmtpConfigured()) {
    console.warn("[shop] Keine Zahlungserinnerungen: SMTP ist nicht eingerichtet.");
    return;
  }
  state.started = true;
  setTimeout(runCheck, FIRST_CHECK_MS).unref();
  setInterval(runCheck, CHECK_INTERVAL_MS).unref();
};
