// Läuft einmal beim Start des Servers (nicht beim Build).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startWaitlistNotifier } = await import("@/lib/shop/waitlist");
    startWaitlistNotifier();
    const { startOverdueVorkasseWatcher } = await import("@/lib/shop/overdue");
    startOverdueVorkasseWatcher();
  }
}
