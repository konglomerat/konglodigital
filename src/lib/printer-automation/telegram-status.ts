import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { BambuPrinter } from "@/lib/bambu";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { readLastPrinterPhoto } from "./local-state";
import type { TelegramConfig } from "./print-monitor";
import { isFreshPrinterState } from "./decision";
import type { Automation } from "./types";

type Card = { messageId: number; photo: string; fingerprint: string };
type GuideCard = { name: string; messageId: number };
type Guide = {
  messageId: number;
  cards: Record<string, GuideCard>;
  footer: { text: string; url: string }[][];
};
type Check = { incident: boolean; job: string; result: string };
type Series = Pick<Automation, "printer_id" | "mode" | "phase" | "series_paused" | "remaining_runs" | "last_run_id" | "revision" | "clearance_check">;
const labels = { printing: "🟢 Druckt", paused: "⏸ Druck pausiert", idle: "Bereit", error: "⚠️ Störung", offline: "Offline", unknown: "Status unbekannt" };
const format = (at: string) => new Date(at).toLocaleString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function statusContent(p: BambuPrinter, series: Series | undefined, check: Check | undefined, photoTime?: string) {
  const fresh = isFreshPrinterState(p, Date.now());
  const printing = fresh && (p.status === "printing" || p.status === "paused");
  const finished = fresh && p.status === "idle" && (p.finishedJobId || p.finishedJobName !== undefined);
  const title = printing ? p.jobName : finished ? p.finishedJobName : undefined;
  const lines = [p.name, fresh ? finished ? "✓ Druck fertig" : labels[p.status] : p.status === "offline" ? "Offline" : "Kein aktueller Druckerstatus"];
  if (title && !/^konglo-[a-f0-9-]{36}$/i.test(title)) lines.push(title);
  if (printing) lines.push(`${p.progress} %${p.remainingMinutes ? ` · noch etwa ${p.remainingMinutes} min` : ""}`);
  if (printing && check?.incident && check.job === (p.jobId || p.jobName || "Druckauftrag")) lines.push("⚠️ " + check.result);
  const buttons: { text: string; url?: string; callback_data?: string }[] = [];
  if (series?.mode === "armed" && series.remaining_runs > 0) {
    lines.push(`${series.series_paused ? "Serie pausiert" : "Serie"} · ${series.remaining_runs} weitere ${series.remaining_runs === 1 ? "Platte" : "Platten"}`);
    if (finished && !series.series_paused && series.phase === "watching" && series.last_run_id
      && p.finishedJobName === "konglo-" + series.last_run_id) {
      const key = `${series.last_run_id}:${series.revision}`;
      if ([`checked:${key}`, `pending:${key}`].includes(series.clearance_check || "")) lines.push("Abräumen bestätigt");
      else { lines.push("Bitte Platte abräumen"); buttons.push({ text: "Drucker geleert", callback_data: "clear:" + key }); }
    }
  }
  if (photoTime) lines.push("Kamerabild vom " + format(photoTime));
  buttons.push({ text: "KongloDigital öffnen", url: "https://digital.konglomerat.org/printers/automation#drucker-" + encodeURIComponent(p.name) });
  return { caption: lines.join("\n").slice(0, 1000), keyboard: { inline_keyboard: [buttons] } };
}

async function updateCard(config: TelegramConfig, directory: string, p: BambuPrinter, series?: Series, check?: Check) {
  const key = createHash("sha256").update(JSON.stringify([config.token.split(":")[0], config.chatId, config.threadId, p.id])).digest("hex");
  const file = path.join(directory, "telegram-card-" + key + ".json");
  let card: Card | null = null;
  try { card = JSON.parse(await fs.readFile(file, "utf8")); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  // An ambiguous initial send requires reconciliation. Never create a second card on retry.
  if (card && !card.messageId) throw new Error("Telegram-Statuskarte wartet auf Abgleich.");
  const photo = await readLastPrinterPhoto(p.id);
  const { caption, keyboard } = statusContent(p, series, check, photo?.capturedAt);
  const hash = photo?.sha256 || card?.photo || "";
  const fingerprint = JSON.stringify([caption, keyboard, hash]);
  if (card?.fingerprint === fingerprint) return card.messageId;
  const data = new FormData();
  data.set("chat_id", config.chatId);
  data.set("reply_markup", JSON.stringify(keyboard));
  let method;
  if (card) {
    data.set("message_id", String(card.messageId));
    if (photo && hash !== card.photo) {
      method = "editMessageMedia";
      data.set("media", JSON.stringify({ type: "photo", media: "attach://photo", caption }));
    } else {
      method = hash ? "editMessageCaption" : "editMessageText";
      data.set(hash ? "caption" : "text", caption);
    }
  } else {
    method = photo ? "sendPhoto" : "sendMessage";
    data.set(photo ? "caption" : "text", caption);
    data.set("message_thread_id", String(config.threadId));
    data.set("disable_notification", "true");
    try { await fs.writeFile(file, JSON.stringify({ messageId: 0 }), { flag: "wx", mode: 0o600 }); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return; throw e; }
  }
  if (photo && (method === "sendPhoto" || method === "editMessageMedia")) {
    data.set("photo", new Blob([new Uint8Array(Buffer.from(photo.jpeg, "base64"))], { type: "image/jpeg" }), "druckkamera.jpg");
  }
  const response = await fetch(`https://api.telegram.org/bot${config.token}/${method}`, {
    method: "POST", body: data, redirect: "error", signal: AbortSignal.timeout(12_000),
  });
  const result = await response.json();
  if (!result.ok && !(card && result.error_code === 400 && /message is not modified/i.test(result.description))) {
    if ((!card && result.error_code >= 400 && result.error_code < 500)
      || (card && result.error_code === 400 && /message to edit not found/i.test(result.description))) await fs.unlink(file);
    throw new Error("Telegram-Statuskarte konnte nicht aktualisiert werden.");
  }
  const messageId = card?.messageId ?? result.result?.message_id;
  if (typeof messageId !== "number" || !Number.isSafeInteger(messageId) || messageId <= 0) throw new Error("Telegram-Statuskarte unbestätigt.");
  const tmp = file + "." + randomUUID();
  await fs.writeFile(tmp, JSON.stringify({ messageId, photo: hash, fingerprint }), { mode: 0o600 });
  await fs.rename(tmp, file);
  return messageId;
}

// This receipt belongs to the existing pinned guide. Its cards describe the last confirmed edit.
async function syncGuide(config: TelegramConfig, directory: string, updates: Record<string, GuideCard>) {
  const scope = [config.token.split(":")[0], config.chatId, config.threadId];
  const key = createHash("sha256").update(JSON.stringify(scope)).digest("hex");
  const file = path.join(directory, "telegram-guide-" + key + ".json");
  let guide: Guide;
  try { guide = JSON.parse(await fs.readFile(file, "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }

  const changed = Object.entries(updates).some(([id, card]) =>
    guide.cards[id]?.messageId !== card.messageId || guide.cards[id]?.name !== card.name);
  if (!changed) return;
  // A missing printer or an unconfirmed replacement must not remove its button.
  const cards = { ...guide.cards, ...updates };
  const ordered = Object.values(cards).sort((a, b) => a.name.localeCompare(b.name, "de") || a.messageId - b.messageId);
  const links = ordered.map(({ name, messageId }) => ({
    text: name, url: `https://t.me/c/${config.chatId.slice(4)}/${config.threadId}/${messageId}`,
  }));
  const rows = [];
  for (let i = 0; i < links.length; i += 2) rows.push(links.slice(i, i + 2));
  const response = await fetch(`https://api.telegram.org/bot${config.token}/editMessageReplyMarkup`, {
    method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error", signal: AbortSignal.timeout(12_000),
    body: JSON.stringify({ chat_id: config.chatId, message_id: guide.messageId,
      reply_markup: { inline_keyboard: [...rows, ...guide.footer] } }),
  });
  const result = await response.json();
  if (!result.ok && !(result.error_code === 400 && /message is not modified/i.test(result.description))) {
    throw new Error("Telegram hat die Links der Druckeranleitung nicht bestätigt.");
  }
  const tmp = file + "." + randomUUID();
  await fs.writeFile(tmp, JSON.stringify({ ...guide, cards }), { mode: 0o600 });
  await fs.rename(tmp, file);
}

export async function syncTelegramCards(config: TelegramConfig, directory: string, printers: BambuPrinter[], checks: Record<string, Check>) {
  const { data, error } = await createSupabaseAdminClient().from("printer_automations")
    .select("printer_id,mode,phase,series_paused,remaining_runs,last_run_id,revision,clearance_check");
  if (error) throw new Error("Druckserien nicht verfügbar.");
  const series = new Map((data as Series[]).map(s => [s.printer_id, s]));
  const updates: Record<string, GuideCard> = {};
  for (const p of printers) {
    try {
      const messageId = await updateCard(config, directory, p, series.get(p.id), checks[p.id]);
      if (messageId) updates[p.id] = { name: p.name, messageId };
    } catch { console.warn("Telegram-Statuskarte ausstehend", p.name); }
  }
  await syncGuide(config, directory, updates);
}
