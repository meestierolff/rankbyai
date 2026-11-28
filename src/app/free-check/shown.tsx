"use client";

import { useEffect, useRef } from "react";
import { reportConversion } from "@/lib/conversions";

/**
 * Rendered together with a result (the homepage hero and /free-check). Asks the server whether this is
 * the first time this check's result is shown; only then the ad conversion goes to GA4 and Google Ads
 * (within consent). Reloads, other tabs and a login redirect never count. The funnel event
 * free_check_completed is recorded on the server when the check finishes (lib/events).
 */
export function CheckShown() {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    fetch("/api/free-check/shown", { method: "POST", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((s: { first?: boolean } | null) => {
        if (s?.first) reportConversion("free_check_completed");
      })
      .catch(() => undefined);
  }, []);
  return null;
}
