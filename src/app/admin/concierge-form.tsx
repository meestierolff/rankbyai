"use client";

import { useState } from "react";
import { inputClass, labelClass } from "@/components/app/ui";
import { ctaClass } from "@/components/brand/primitives";

/** Brands one of your own reports for a prospect agency, under a new link (POST /api/admin/concierge). */
export function ConciergeForm() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ url: string; pitch_image: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        setResult(null);
        const fd = new FormData(e.currentTarget);
        const res = await fetch("/api/admin/concierge", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(Object.fromEntries(["report", "name", "color", "website", "logo_url"].map((k) => [k, String(fd.get(k) ?? "")]))),
        }).catch(() => null);
        const json = (await res?.json().catch(() => null)) as { url?: string; pitch_image?: string; message?: string } | null;
        if (res?.ok && json?.url) setResult({ url: json.url, pitch_image: json.pitch_image ?? "" });
        else setError(json?.message ?? "Something went wrong.");
        setBusy(false);
      }}
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1"><span className={labelClass}>Report link (one of yours)</span><input name="report" required className={inputClass} placeholder="https://rankbyai.live/r/…" /></label>
        <label className="flex flex-col gap-1"><span className={labelClass}>Agency name</span><input name="name" required maxLength={80} className={inputClass} placeholder="Acme Local SEO" /></label>
        <label className="flex flex-col gap-1"><span className={labelClass}>Brand colour (optional)</span><input name="color" className={inputClass} placeholder="#1f6feb" /></label>
        <label className="flex flex-col gap-1"><span className={labelClass}>Agency website (optional)</span><input name="website" className={inputClass} placeholder="https://acme.example" /></label>
        <label className="flex flex-col gap-1 md:col-span-2"><span className={labelClass}>Logo URL (optional, https PNG or JPEG)</span><input name="logo_url" className={inputClass} placeholder="https://acme.example/logo.png" /></label>
      </div>
      <button type="submit" disabled={busy} className={ctaClass("md", "w-fit cursor-pointer border-0")}><span>{busy ? "Creating…" : "Create branded link"}</span></button>
      {error ? <p role="alert" className="m-0 text-[14px] text-danger">{error}</p> : null}
      {result ? (
        <p className="m-0 text-[14px] leading-normal">
          Branded link: <a href={result.url} className="text-fg underline">{result.url}</a> · <a href={result.pitch_image} className="text-muted-foreground underline">pitch image</a>
        </p>
      ) : null}
    </form>
  );
}
