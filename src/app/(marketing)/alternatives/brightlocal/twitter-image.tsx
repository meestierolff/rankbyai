import { OG_SIZE, ogCard } from "@/lib/og";
import { seoPage } from "@/lib/seo-pages";

const page = seoPage("/alternatives/brightlocal")!;

export const alt = page.ogCard?.title ?? page.h1;
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogCard({ eyebrow: page.eyebrow, title: page.ogCard?.title ?? page.h1, footer: page.ogCard?.footer });
}
