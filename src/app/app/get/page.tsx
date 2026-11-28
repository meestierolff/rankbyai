import type { Metadata } from "next";
import { requireSession } from "@/lib/auth";
import { GetClient } from "./get-client";

export const metadata: Metadata = { title: "Checkout", robots: { index: false, follow: false } };

/**
 * Where the two buttons under a free-check result lead (after Google sign-in): it opens Stripe
 * Checkout for the product at once and carries the checked business into this workspace. A client
 * component starts the checkout with a POST, so a prefetch of this page never creates a session.
 */
export default async function GetPage() {
  await requireSession("/app/get");
  return <GetClient />;
}
