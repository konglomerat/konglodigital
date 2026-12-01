import type { CollectionAfterChangeHook } from 'payload'

// Auch das lokale CMS arbeitet mit der Produktivdatenbank, deshalb immer die
// Live-Website.
const CHECK_URL = 'https://digital.konglomerat.org/api/shop/waitlist/check'

/**
 * Sagt der Website nach dem Speichern Bescheid, damit sie die Warteliste
 * prüft. Sie entscheidet selbst, ob Mails rausgehen. Klappt die Meldung nicht,
 * wird trotzdem gespeichert; die stündliche Prüfung der Website holt es nach.
 */
export const requestWaitlistCheck: CollectionAfterChangeHook = async ({ doc, req }) => {
  if (!doc.published || doc.status !== 'available') return doc
  try {
    const response = await fetch(CHECK_URL, { method: 'POST', signal: AbortSignal.timeout(3000) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
  } catch (error) {
    req.payload.logger.warn(
      `Warteliste nicht angestoßen: ${error instanceof Error ? error.message : 'unbekannter Fehler'}`,
    )
  }
  return doc
}
