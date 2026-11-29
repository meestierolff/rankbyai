"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ctaClass } from "@/components/brand/primitives";
import { COUNTRY_OPTION_GROUPS } from "@/lib/countries";
import { PITCH_MAX_NICHES, PITCH_RADII } from "@/lib/pitch/rules";
import { inputClass, labelClass } from "./ui";

const send = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const messageOf = async (res: Response, fallback: string) => ((await res.json().catch(() => ({}))) as { message?: string }).message ?? fallback;

export interface SetupValues {
  niches: string[];
  city: string;
  country: string;
  radius_miles: number;
  brand_name: string;
  brand_color: string;
  brand_website: string;
  logo_url: string;
}

/** Setup, once: what to look for, where, and the brand every report carries. */
export function PitchSetupForm({ initial, canEdit }: { initial: SetupValues; canEdit: boolean }) {
  const router = useRouter();
  const [v, setV] = useState({ ...initial, niches: initial.niches.join(", ") });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <form
      className="grid grid-cols-1 gap-4 md:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setNote(null);
        const res = await send("/api/pitch/setup", { ...v, radius_miles: Number(v.radius_miles) });
        setBusy(false);
        if (!res.ok) return setNote({ ok: false, text: await messageOf(res, "The setup could not be saved.") });
        setNote({ ok: true, text: "Saved. Today's reports are being prepared; they appear below as they are ready." });
        router.refresh();
      }}
    >
      <label className="flex flex-col gap-[6px] md:col-span-2">
        <span className={labelClass}>Services your clients offer (up to {PITCH_MAX_NICHES}, comma-separated)</span>
        <input value={v.niches} onChange={set("niches")} required placeholder="dentist, orthodontist" className={inputClass} disabled={!canEdit} />
      </label>
      <label className="flex flex-col gap-[6px]">
        <span className={labelClass}>City</span>
        <input value={v.city} onChange={set("city")} required placeholder="Austin, TX" className={inputClass} disabled={!canEdit} />
      </label>
      <label className="flex flex-col gap-[6px]">
        <span className={labelClass}>Country</span>
        <select value={v.country} onChange={set("country")} className={inputClass} disabled={!canEdit}>
          {COUNTRY_OPTION_GROUPS.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-[6px]">
        <span className={labelClass}>Radius of each report</span>
        <select value={String(v.radius_miles)} onChange={set("radius_miles")} className={inputClass} disabled={!canEdit}>
          {PITCH_RADII.map((r) => <option key={r} value={r}>{r} miles from the business</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-[6px]">
        <span className={labelClass}>Agency name (on every report)</span>
        <input value={v.brand_name} onChange={set("brand_name")} required maxLength={80} className={inputClass} disabled={!canEdit} />
      </label>
      <label className="flex flex-col gap-[6px]">
        <span className={labelClass}>Brand colour (optional)</span>
        <input value={v.brand_color} onChange={set("brand_color")} placeholder="#1F6FEB" pattern="#[0-9a-fA-F]{6}" className={inputClass} disabled={!canEdit} />
      </label>
      <label className="flex flex-col gap-[6px]">
        <span className={labelClass}>Agency website (optional)</span>
        <input value={v.brand_website} onChange={set("brand_website")} type="url" placeholder="https://youragency.com" className={inputClass} disabled={!canEdit} />
      </label>
      <label className="flex flex-col gap-[6px] md:col-span-2">
        <span className={labelClass}>Logo image address (optional, https)</span>
        <input value={v.logo_url} onChange={set("logo_url")} type="url" placeholder="https://youragency.com/logo.png" className={inputClass} disabled={!canEdit} />
      </label>
      {note ? <p role={note.ok ? "status" : "alert"} className={`m-0 text-[14px] md:col-span-2 ${note.ok ? "text-g1" : "text-danger"}`}>{note.text}</p> : null}
      {canEdit ? <button type="submit" disabled={busy} className={ctaClass("sm", "w-fit cursor-pointer border-0")}><span>{busy ? "Saving…" : "Save setup"}</span></button> : <span className="text-[13px] text-dim">Only the workspace owner can change the setup.</span>}
    </form>
  );
}

/** Use one of the month's reports for a business the agency names itself (no screen). */
export function NamedReportForm({ niches, disabled }: { niches: string[]; disabled: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [niche, setNiche] = useState(niches[0] ?? "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setNote(null);
        const res = await send("/api/pitch/named", { name, city, niche });
        setBusy(false);
        if (!res.ok) return setNote({ ok: false, text: await messageOf(res, "The report could not be added.") });
        setName("");
        setCity("");
        setNote({ ok: true, text: "Added. The report is built in a few minutes and appears below." });
        router.refresh();
      }}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <label className="flex flex-col gap-[6px]"><span className={labelClass}>Business name</span><input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={120} className={inputClass} disabled={disabled} /></label>
        <label className="flex flex-col gap-[6px]"><span className={labelClass}>City</span><input value={city} onChange={(e) => setCity(e.target.value)} required minLength={2} maxLength={120} className={inputClass} disabled={disabled} /></label>
        <label className="flex flex-col gap-[6px]">
          <span className={labelClass}>Service to check</span>
          <select value={niche} onChange={(e) => setNiche(e.target.value)} className={inputClass} disabled={disabled}>
            {niches.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>
      {note ? <p role={note.ok ? "status" : "alert"} className={`m-0 text-[14px] ${note.ok ? "text-g1" : "text-danger"}`}>{note.text}</p> : null}
      <button type="submit" disabled={busy || disabled} className={ctaClass("sm", "w-fit cursor-pointer border-0")}><span>{busy ? "Adding…" : "Use a report for this business"}</span></button>
    </form>
  );
}

/** Operator only (/admin): switch a plan on for an agency's account, or end it. */
export function AdminPitchForm() {
  const [email, setEmail] = useState("");
  const [tier, setTier] = useState("pitch_10");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const go = async (action: "enable" | "end") => {
    setBusy(true);
    setNote(null);
    const res = await send("/api/admin/pitch", { email, action, tier });
    setBusy(false);
    setNote(res.ok ? { ok: true, text: action === "enable" ? `Switched on (${tier}). The month starts now.` : "Ended. Delivered links keep their brand." } : { ok: false, text: await messageOf(res, "That did not work.") });
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-[6px]"><span className={labelClass}>Owner&apos;s email</span><input value={email} onChange={(e) => setEmail(e.target.value)} type="email" className={inputClass} /></label>
        <label className="flex flex-col gap-[6px]">
          <span className={labelClass}>Tier</span>
          <select value={tier} onChange={(e) => setTier(e.target.value)} className={inputClass}><option value="pitch_10">Pitch 10</option><option value="pitch_30">Pitch 30</option></select>
        </label>
        <button type="button" disabled={busy || !email} onClick={() => go("enable")} className={ctaClass("sm", "cursor-pointer border-0")}><span>Switch on</span></button>
        <button type="button" disabled={busy || !email} onClick={() => go("end")} className="cursor-pointer rounded-lg border border-border bg-transparent px-3 py-2 text-[14px] text-fg">End plan</button>
      </div>
      {note ? <p role={note.ok ? "status" : "alert"} className={`m-0 text-[14px] ${note.ok ? "text-g1" : "text-danger"}`}>{note.text}</p> : null}
    </div>
  );
}
