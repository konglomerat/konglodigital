"use client";

// Auf der Bestätigungsseite: nach der Rückkehr von PayPal das Geld
// einziehen lassen, und den Warenkorb leeren, sobald die Bestellung steht.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import Button from "@/components/knglmrt/Button";
import Notice from "@/components/knglmrt/Notice";
import type { ShopCaptureResponse } from "@/app/api/shop/orders/[token]/capture/route";

import { useShopCart } from "../../ShopCart";

export default function OrderClientEffects({
  token,
  needsCapture,
  placed,
}: Readonly<{
  token: string;
  /** PayPal-Rückkehr, Bestellung noch nicht bezahlt. */
  needsCapture: boolean;
  /** Bestellung steht (Vorkasse angelegt oder PayPal bezahlt). */
  placed: boolean;
}>) {
  const router = useRouter();
  const { clear, ready } = useShopCart();
  const started = useRef(false);
  const [state, setState] = useState<"idle" | "working" | "pending" | "error">(
    needsCapture ? "working" : "idle",
  );
  const [message, setMessage] = useState<string | null>(null);
  const [declined, setDeclined] = useState(false);

  useEffect(() => {
    if (placed && ready) clear();
  }, [placed, ready, clear]);

  useEffect(() => {
    if (!needsCapture || started.current) return;
    started.current = true;
    void (async () => {
      try {
        const response = await fetch(`/api/shop/orders/${encodeURIComponent(token)}/capture`, {
          method: "POST",
        });
        const result = (await response.json().catch(() => null)) as ShopCaptureResponse | null;
        if (result?.ok) {
          if (result.status === "pending") {
            setState("pending");
            return;
          }
          router.replace(`/shop/bestellung/${token}`);
          router.refresh();
          return;
        }
        setState("error");
        // 402: PayPal hat abgelehnt; 502 heißt nur „nicht erreichbar“.
        setDeclined(response.status === 402);
        setMessage(result && !result.ok ? result.error : "Die Zahlung ließ sich nicht prüfen.");
      } catch {
        setState("error");
        setMessage("Keine Verbindung. Lade die Seite gleich noch einmal.");
      }
    })();
  }, [needsCapture, router, token]);

  if (state === "working") {
    return (
      <Notice tone="grau" faceNumber={12}>
        Wir prüfen deine PayPal-Zahlung …
      </Notice>
    );
  }
  if (state === "pending") {
    return (
      <Notice tone="gelb" faceNumber={22}>
        PayPal prüft die Zahlung noch. Sobald sie durch ist, bekommst du eine Mail von uns.
      </Notice>
    );
  }
  if (state === "error") {
    return (
      <div className="flex flex-col items-start gap-3">
        <Notice tone="rosa" faceNumber={14}>
          {message}
        </Notice>
        {/* Mit Token: Die Kasse storniert die offene Bestellung (nachdem sie
            bei PayPal geprüft hat, dass nichts eingezogen wurde), damit der
            neue Versuch nicht am eigenen reservierten Bestand scheitert. */}
        <Button
          href={`/shop/kasse?paypal=${declined ? "abgelehnt" : "abgebrochen"}&bestellung=${encodeURIComponent(token)}`}
          kind="secondary"
          size="small"
        >
          Zurück zur Kasse
        </Button>
      </div>
    );
  }
  return null;
}
