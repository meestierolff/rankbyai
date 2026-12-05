import "server-only";
import { packsOpen, pitchPlanOpen } from "@/lib/availability";
import { next, shipped, type Release, type SaleState } from "@/data/roadmap";

const saleState = (): SaleState => ({ packsOpen: packsOpen(), pitchOpen: pitchPlanOpen() });

/** What shipped, and when (the same list as the public /roadmap page), as true on this deployment today. */
export const changelog = (): Release[] => shipped(saleState());

/** What we build next, leaving out anything already on sale on this deployment. */
export const roadmapNext = () => next(saleState());
