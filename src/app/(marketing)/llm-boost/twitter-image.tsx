import { LLM_BOOST_PAGE as P } from "@/lib/llm-boost";
import { OG_SIZE, ogCard } from "@/lib/og";

export const alt = P.h1;
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogCard({ eyebrow: P.eyebrow, title: P.h1, footer: `${P.price} · No guaranteed rankings · Dated before/after grid` });
}
