import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { GetClient, type Product } from "./get-client";

export const metadata: Metadata = { title: "Checkout", robots: { index: false, follow: false } };

const PRODUCTS: readonly Product[] = ["pack_25", "pack_100", "lifetime"];

/**
 * Where the two buttons under a free-check result lead (after Google sign-in): /app/get/pack_25 or
 * /app/get/lifetime. The product is in the path, not the query, so it survives the sign-in redirect,
 * and an unknown product is a 404 rather than a guess. A client component starts the checkout with a
 * POST, so a prefetch of this page never creates a session.
 */
export default async function GetPage({ params }: { params: Promise<{ product: string }> }) {
  const { product } = await params;
  if (!PRODUCTS.includes(product as Product)) notFound();
  await requireSession(`/app/get/${product}`);
  return <GetClient product={product as Product} />;
}
