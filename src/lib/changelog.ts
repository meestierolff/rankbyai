import "server-only";
import { packsOpen } from "@/lib/availability";
import { shipped, type Release } from "@/data/roadmap";

/** What shipped, and when (the same list as the public /roadmap page), as true on this deployment today. */
export const changelog = (): Release[] => shipped({ packsOpen: packsOpen() });
