import { z } from "zod";
import { err, json, requireOwner, withSession } from "@/lib/api";
import { captureServer } from "@/lib/analytics-server";
import { attributionForWorkspace, recordEvent } from "@/lib/events";
import { deleteCredential, saveCredential } from "@/lib/keys";

const Save = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("dataforseo"), login: z.string().trim().min(3).max(200), password: z.string().min(4).max(200) }),
  z.object({ provider: z.enum(["openai", "perplexity", "gemini"]), key: z.string().trim().min(12).max(400) }),
]);

/**
 * Key vault endpoints. Write-only by design: POST tests + stores a key, DELETE removes it.
 * There is no GET here and no response ever contains a key or its ciphertext.
 */
export async function POST(request: Request) {
  return withSession(async (ctx) => {
    const denied = requireOwner(ctx);
    if (denied) return denied;
    const parsed = Save.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return err(400, "invalid_body", "Enter the key (or the DataForSEO login and password).");
    const result = await saveCredential(ctx.workspace.id, parsed.data);
    await captureServer("key_saved", ctx.workspace.id, { provider: parsed.data.provider, valid: result.ok });
    // The funnel step is the workspace's first working key, once per workspace.
    if (result.ok) await recordEvent("keys_connected", { key: ctx.workspace.id, workspaceId: ctx.workspace.id, plan: ctx.workspace.plan, attribution: await attributionForWorkspace(ctx.workspace.id), headers: request.headers, props: { provider: parsed.data.provider } });
    return result.ok ? json({ ok: true, message: result.message }) : err(400, "key_rejected", result.message);
  });
}

export async function DELETE(request: Request) {
  return withSession(async (ctx) => {
    const denied = requireOwner(ctx);
    if (denied) return denied;
    const provider = z.enum(["dataforseo", "openai", "perplexity", "gemini"]).safeParse(new URL(request.url).searchParams.get("provider"));
    if (!provider.success) return err(400, "invalid_provider", "Unknown provider.");
    const ok = await deleteCredential(ctx.workspace.id, provider.data);
    return ok ? json({ ok: true }) : err(500, "server_error", "The key could not be deleted.");
  });
}
