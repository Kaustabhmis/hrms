"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CircleExclamationPoint, LoaderCircle } from "lucide-react";

type Tier = "study_100" | "premium_300";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void; on: (event: string, cb: () => void) => void };
  }
}

const CHECKOUT_SRC = "https://checkout.razorpay.com/v1/checkout.js";

function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${CHECKOUT_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("Could not load Razorpay Checkout.")));
      return;
    }
    const script = document.createElement("script");
    script.src = CHECKOUT_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load Razorpay Checkout. Check your connection and try again."));
    document.body.appendChild(script);
  });
}

export function SubscribeButton({ tier, billing, email, name }: { tier: Tier; billing: "monthly" | "yearly"; email: string; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/razorpay/create-subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tier, billing }),
      });
      const payload = (await response.json().catch(() => ({}))) as { subscriptionId?: string; keyId?: string; error?: string };
      if (!response.ok || !payload.subscriptionId || !payload.keyId) {
        throw new Error(payload.error ?? "We could not start your subscription. Please try again.");
      }

      await loadCheckout();
      if (!window.Razorpay) throw new Error("Razorpay Checkout did not load.");

      const checkout = new window.Razorpay({
        key: payload.keyId,
        subscription_id: payload.subscriptionId,
        name: "BISCS Academy",
        description: `${tier === "premium_300" ? "Premium Plan" : "Study Plan"} — ${billing === "yearly" ? "yearly" : "monthly"}`,
        prefill: { name, email },
        theme: { color: "#4f46e5" },
        handler: () => {
          router.push("/dashboard?payment=processing");
          router.refresh();
        },
        modal: {
          ondismiss: () => setBusy(false),
        },
      });
      checkout.on("payment.failed", () => {
        setError("The payment did not go through. You can try again with the same or another method.");
        setBusy(false);
      });
      checkout.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={start}
        disabled={busy}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-5 py-3 text-base font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {busy ? "Opening secure checkout…" : "Pay & subscribe with Razorpay"}
      </button>
      {error && (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">
          <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {error}
        </p>
      )}
    </div>
  );
}
