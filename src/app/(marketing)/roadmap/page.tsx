import type { Metadata } from "next";
import { ProsePage } from "@/components/marketing/page-shell";
import { changelog, roadmapNext } from "@/lib/changelog";

export const metadata: Metadata = {
  title: "Changelog and roadmap",
  description: "What RankbyAI shipped, with dates, and what we are building next.",
  alternates: { canonical: "/roadmap" },
};

const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Public changelog (from the git history, see src/data/roadmap.ts) and the next three things. */
export default function RoadmapPage() {
  const releases = changelog();
  return (
    <ProsePage eyebrow="Changelog" title="What shipped, and what is next" updated={day(releases[0].date)} intro="Everything below is live, with the date it went live. The list at the top is what we are building next, in order.">
      <h2>Next</h2>
      <ol>
        {roadmapNext().map((n) => (
          <li key={n.title}><strong>{n.title}.</strong> {n.detail}</li>
        ))}
      </ol>
      <h2>Shipped</h2>
      {releases.map((r) => (
        <section key={r.date}>
          <h3>{day(r.date)}: {r.title}</h3>
          <ul>{r.items.map((i) => <li key={i}>{i}</li>)}</ul>
        </section>
      ))}
    </ProsePage>
  );
}
