// maxerp-read — reads photos of bills / GRNs / week plans for MAX ERP (Kitting 360).
// The browser sends { prompt, images: [{ media_type, data(base64) }] } with the
// signed-in user's token; we check their DEPL permission, ask Claude, return { text }.
// Needs the ANTHROPIC_API_KEY secret (Supabase → Edge Functions → Secrets).
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const MAX_IMAGES = 8;
const MAX_IMAGE_B64 = 7_000_000;   // ~5 MB per image
const MAX_PROMPT = 60_000;
const TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply(405, { error: "Use POST" });

  // who is asking, and may they?
  const auth = req.headers.get("Authorization") || "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return reply(401, { code: "not_signed_in", error: "Please sign in again." });
  const { data: ok, error: permErr } = await sb.rpc("maxerp_can_read_documents");
  if (permErr || ok !== true) {
    return reply(403, { code: "not_granted", error: "You need MAX ERP or Kitting 360 \"add\" permission to read photos." });
  }

  // what they sent
  let body: { prompt?: unknown; images?: unknown };
  try { body = await req.json(); } catch { return reply(400, { error: "Bad request" }); }
  const prompt = typeof body.prompt === "string" ? body.prompt : "";
  const images = Array.isArray(body.images) ? body.images : [];
  if (!prompt || prompt.length > MAX_PROMPT) return reply(400, { error: "Missing or too long prompt" });
  if (!images.length || images.length > MAX_IMAGES) return reply(400, { error: `Attach 1 to ${MAX_IMAGES} pages` });
  const blocks: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const im of images as { media_type?: string; data?: string }[]) {
    if (!im || !TYPES.has(String(im.media_type)) || typeof im.data !== "string" || im.data.length > MAX_IMAGE_B64) {
      return reply(400, { error: "Each page must be a JPEG/PNG/WebP/GIF image under 5 MB" });
    }
    blocks.push({ type: "image", source: { type: "base64", media_type: im.media_type as "image/jpeg", data: im.data } });
  }
  blocks.push({ type: "text", text: prompt });

  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return reply(503, { code: "no_key", error: "Photo reading is not set up yet: add the ANTHROPIC_API_KEY secret to the maxerp-read function in Supabase." });
  const client = new Anthropic({ apiKey: key });

  try {
    const msg = await client.beta.messages.stream({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      messages: [{ role: "user", content: blocks }],
    } as Anthropic.Beta.MessageCreateParamsStreaming).finalMessage();
    if (msg.stop_reason === "refusal") return reply(422, { code: "refused", error: "The photo could not be read." });
    const text = msg.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("");
    return reply(200, { text, truncated: msg.stop_reason === "max_tokens" });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return reply(429, { code: "rate_limited", error: "Busy right now — try again in a minute." });
    if (e instanceof Anthropic.AuthenticationError) return reply(503, { code: "no_key", error: "The ANTHROPIC_API_KEY secret is not valid." });
    if (e instanceof Anthropic.APIError) return reply(502, { error: `Reader error ${e.status ?? ""}: ${e.message}`.slice(0, 300) });
    return reply(500, { error: String((e as Error)?.message || e).slice(0, 300) });
  }
});
