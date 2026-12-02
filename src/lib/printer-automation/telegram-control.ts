import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { controlPrint } from "./bridge";
import { warningKeyboard, type TelegramConfig, type WarningTarget } from "./print-monitor";

type Message = { message_id: number; text?: string; caption?: string };
type Confirmation = { alertId: string; actor: number; message: number; chatId?: string; expires: number; paused: boolean };
const dir = () => path.resolve(process.env.PRINTER_AUTOMATION_DATA_DIR || ".data/printer-automation", "druckueberwachung");

async function telegram(config: TelegramConfig, method: string, payload: object) {
  const response = await fetch(`https://api.telegram.org/bot${config.token}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    redirect: "error", signal: AbortSignal.timeout(4500),
  });
  const body = await response.json();
  if (!response.ok || !body.ok) throw new Error("Telegram nicht erreichbar");
  return body.result;
}

export async function warningControl(config: TelegramConfig, data: string, actor: number, queryId: string, msg: Message, originChatId = config.chatId) {
  const answer = (text: string) => Response.json({ method: "answerCallbackQuery", callback_query_id: queryId, text });
  const match = /^pc:(pause|ask|yes|back):([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.exec(data);
  if (!match || !Number.isSafeInteger(actor) || process.env.PRINTER_AUTOMATION_LIVE_ENABLED !== "true") return answer("Drucksteuerung nicht verfügbar.");
  const admins = await telegram(config, "getChatAdministrators", { chat_id: config.chatId }).catch(() => null);
  if (!admins) return answer("Gruppenrechte konnten nicht geprüft werden. Bitte erneut versuchen.");
  if (!Array.isArray(admins) || !admins.some(a => a.user?.id === actor && ["creator", "administrator"].includes(a.status)))
    return answer("Die Drucksteuerung ist für Gruppenadmins freigegeben.");
  const [, action, id] = match;
  const message = { chat_id: originChatId, message_id: msg.message_id };
  let alertId = id;
  let expired = false;
  const content = msg.caption ?? msg.text ?? "";
  let paused = content.endsWith("✓ Druck pausiert.");
  if (action === "yes" || action === "back") {
    const file = path.join(dir(), `control-confirm-${id}.json`);
    let c: Confirmation;
    try { c = JSON.parse(await fs.readFile(file, "utf8")); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return answer("Diese Nachfrage ist erledigt."); throw e; }
    expired = c.expires < Date.now();
    if ((c.chatId ?? config.chatId) !== originChatId || c.message !== msg.message_id || (!expired && c.actor !== actor)) return answer("Nur die Person, die den Abbruch angefordert hat, kann hier bestätigen.");
    try { await fs.unlink(file); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return answer("Schon bearbeitet."); throw e; }
    alertId = c.alertId;
    paused = c.paused;
  }
  let target: WarningTarget;
  try { target = JSON.parse(await fs.readFile(path.join(dir(), `control-target-${alertId}.json`), "utf8")); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return answer("Diese Warnung ist nicht mehr aktuell."); throw e; }
  const stage = paused ? "paused" : "normal";
  if (action === "ask" || action === "back" || expired) {
    const nonce = action === "ask" ? randomUUID() : undefined;
    if (nonce) await fs.writeFile(path.join(dir(), `control-confirm-${nonce}.json`), JSON.stringify({
      alertId, actor, chatId: originChatId, message: msg.message_id, expires: Date.now() + 120_000, paused,
    } satisfies Confirmation), { flag: "wx", mode: 0o600 });
    await telegram(config, "editMessageReplyMarkup", { ...message, reply_markup: warningKeyboard(target.name, alertId, stage, nonce) });
    return answer(nonce ? `Druck auf ${target.name} endgültig abbrechen?` : expired ? "Bestätigung abgelaufen." : "Abbruch verworfen.");
  }
  // An HTTP retry must never send another physical command.
  const hash = createHash("sha256").update(queryId).digest("hex");
  try { await fs.writeFile(path.join(dir(), `control-receipt-${hash}`), "", { flag: "wx", mode: 0o600 }); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return answer("Schon bearbeitet."); throw e; }
  await telegram(config, "answerCallbackQuery", { callback_query_id: queryId, text: "Befehl wird am Drucker geprüft." }).catch(() => {});
  let result: string;
  let nextStage: "paused" | "done" | "normal" = stage;
  try {
    await controlPrint(target.printerId, target.jobKey, action === "yes" ? "stop" : "pause");
    result = action === "yes" ? "✓ Druck abgebrochen." : "✓ Druck pausiert.";
    nextStage = action === "yes" ? "done" : "paused";
  } catch { result = "Befehl unbestätigt. Bitte den aktuellen Druckerstatus auf KongloDigital prüfen."; }
  const keyboard = warningKeyboard(target.name, alertId, nextStage);
  const updated = content.split("\n\nBedienung\n")[0].slice(0, 900) + "\n\nBedienung\n" + result;
  const photo = msg.caption !== undefined;
  try {
    await telegram(config, photo ? "editMessageCaption" : "editMessageText", {
      ...message, [photo ? "caption" : "text"]: updated, reply_markup: keyboard,
    });
  } catch {
    await telegram(config, "sendMessage", { ...(config.eventChatId ? { chat_id: config.eventChatId } : { chat_id: config.chatId, message_thread_id: config.threadId }),
      text: `${target.name} · ${result}`, reply_markup: { inline_keyboard: keyboard.inline_keyboard.slice(-1) } });
  }
  return new Response(null, { status: 200 });
}
