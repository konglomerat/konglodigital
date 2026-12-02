import { createHmac, timingSafeEqual } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { printerTelegramKeyboard, telegramConfig } from "@/lib/printer-automation/print-monitor";
import { warningControl } from "@/lib/printer-automation/telegram-control";
import { readLimitedBody } from "@/lib/printer-automation/templates";

export const runtime = "nodejs";

type Button = { callback_data?: string };
type Callback = { id?: string; data?: string; from?: { is_bot: boolean; id?: number }; message?: {
  chat?: { id: number }; from?: { id: number }; message_thread_id?: number; message_id?: number;
  caption?: string; text?: string; reply_markup?: { inline_keyboard?: Button[][] };
} };

export async function POST(request: Request) {
  const header = request.headers.get("x-telegram-bot-api-secret-token");
  if (!header) return new Response(null, { status: 403 });
  const config = await telegramConfig();
  if (!config) return new Response(null, { status: 503 });
  const expected = createHmac("sha256", config.token).update("konglodigital/printer-clearance/webhook-v1").digest("hex");
  const supplied = Buffer.from(header);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, Buffer.from(expected))) return new Response(null, { status: 403 });

  let query: Callback | undefined;
  try { query = JSON.parse((await readLimitedBody(request.body, 32_768)).toString()).callback_query; }
  catch { return new Response(null, { status: 400 }); }
  if (!query || typeof query.id !== "string") return new Response(null, { status: 200 });
  const answer = (text: string) => Response.json({ method: "answerCallbackQuery", callback_query_id: query.id, text });
  const message = query.message;
  const eventChat = !!config.eventChatId && String(message?.chat?.id) === config.eventChatId;
  const match = /^clear:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):([1-9]\d{0,15})$/.exec(query.data ?? "");
  if (query.from?.is_bot !== false
    || !message || (!eventChat && (String(message.chat?.id) !== config.chatId || message.message_thread_id !== config.threadId))
    || String(message.from?.id) !== config.token.split(":")[0] || !message.message_id || !(message.text || message.caption)
    || !message.reply_markup?.inline_keyboard?.some(row => row.some(button => button.callback_data === query.data))) {
    return answer("Diese Schaltfläche gehört zu keiner gültigen Druckermeldung.");
  }

  if (query.data?.startsWith("pc:")) return warningControl(config, query.data, query.from.id!, query.id, { ...message, message_id: message.message_id }, eventChat ? config.eventChatId : config.chatId);
  if (!match || !Number.isSafeInteger(Number(match[2]))) return answer("Unbekannte Aktion.");
  if (eventChat) {
    // The voluntary notification group does not grant workshop permissions.
    const membership = await fetch(`https://api.telegram.org/bot${config.token}/getChatMember`, {
      method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error", signal: AbortSignal.timeout(4500),
      body: JSON.stringify({ chat_id: config.chatId, user_id: query.from.id }),
    }).then(r => r.json()).catch(() => null);
    if (!membership?.ok || !(["creator", "administrator", "member"].includes(membership.result?.status)
      || (membership.result?.status === "restricted" && membership.result?.is_member === true))) {
      return answer("Abräumen bitte als Mitglied im Thema der Werkstatt bestätigen.");
    }
  }
  const { data: accepted, error } = await createSupabaseAdminClient().rpc("request_printer_clearance_check", {
    p_run: match[1], p_revision: Number(match[2]),
  });
  if (error) return new Response(null, { status: 503 });
  if (!accepted) return answer("Schon bestätigt oder die Serie wartet nicht mehr aufs Abräumen.");

  // The confirmation is durable even if Telegram cannot edit the topic message.
  // The monitor owns fixed status cards, so an old callback cannot overwrite a newer job.
  if (!config.eventChatId || eventChat) await fetch(`https://api.telegram.org/bot${config.token}/editMessageText`, {
    method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error", signal: AbortSignal.timeout(2500),
    body: JSON.stringify({ chat_id: String(message.chat?.id), message_id: message.message_id,
      text: `${message.text}\n✓ Abräumen bestätigt. Kameraprüfung angefordert.`, reply_markup: printerTelegramKeyboard() }),
  }).catch(() => {});
  return answer("Abräumen bestätigt. Die Automatik prüft das Druckbett erneut.");
}
