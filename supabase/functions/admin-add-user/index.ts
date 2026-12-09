// admin-add-user — "＋ Add new user" on Users & Permissions (depl-admin.html).
//
// An Admin or Director types an email, role and modules. This function:
//   1. checks the caller is an active Admin or Director (from adm.users, read as the caller);
//   2. creates the login with the service key (kept here on the server, never in a browser):
//      email marked confirmed; with a password if the Admin set one, otherwise the person
//      signs in with Google using that email (Supabase links the Google sign-in to it);
//   3. applies role, modules, name and department through adm.save_user, called AS THE CALLER,
//      so every rule of the existing screen applies and the change is in the person's history.
//
// Body: { email, full_name?, department?, role, permissions: {module: {view:true,...}}, password? }
// Replies: 200 { user_id, warning? } · 409 { code:"exists", user_id } · 4xx { code, error }
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ROLES = ["STAFF", "ADMIN", "DIRECTOR", "PUBLIC"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply(405, { code: "method", error: "POST only" });

  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return reply(401, { code: "not_signed_in", error: "Please sign in again." });
  const asCaller = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: who, error: whoErr } = await asCaller.auth.getUser();
  if (whoErr || !who?.user) return reply(401, { code: "not_signed_in", error: "Please sign in again." });

  const { data: me } = await asCaller.schema("adm").from("users")
    .select("role, is_active, archived_at").eq("user_id", who.user.id).maybeSingle();
  if (!me || !me.is_active || me.archived_at || !["DIRECTOR", "ADMIN"].includes(me.role)) {
    return reply(403, { code: "not_admin", error: "Only an Admin or Director can add people." });
  }

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(400, { code: "bad_body", error: "Bad request." }); }
  const email = String(b.email || "").trim().toLowerCase();
  const role = String(b.role || "STAFF").toUpperCase();
  const password = b.password == null || b.password === "" ? null : String(b.password);
  const fullName = String(b.full_name || "").trim().slice(0, 80);
  const department = String(b.department || "").trim().slice(0, 60);
  const perms = b.permissions && typeof b.permissions === "object" ? b.permissions : {};

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) return reply(400, { code: "bad_email", error: "Type a proper email address." });
  if (!ROLES.includes(role)) return reply(400, { code: "bad_role", error: "Role must be Staff, Admin, Director or Public." });
  if (role === "DIRECTOR" && me.role !== "DIRECTOR") return reply(403, { code: "not_director", error: "Only a Director can make someone a Director." });
  if (password !== null && (password.length < 8 || password.length > 72)) return reply(400, { code: "bad_password", error: "The password must be 8 to 72 characters." });

  const svc = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: old } = await svc.schema("adm").from("users").select("user_id").eq("email", email).is("archived_at", null).maybeSingle();
  if (old) return reply(409, { code: "exists", user_id: old.user_id, error: "This email already has a login." });

  const { data: made, error: makeErr } = await svc.auth.admin.createUser({
    email, email_confirm: true, ...(password ? { password } : {}),
    user_metadata: fullName ? { full_name: fullName } : {},
  });
  if (makeErr || !made?.user) {
    const msg = makeErr?.message || "Could not create the login.";
    if (/already|registered|exists/i.test(msg)) return reply(409, { code: "exists", user_id: null, error: "This email already has a login." });
    return reply(400, { code: "create_failed", error: msg });
  }
  const id = made.user.id;

  // Role, modules, details and "switched on" — through the same function as the Save button.
  const { error: saveErr } = await asCaller.schema("adm").rpc("save_user", {
    p_user_id: id, p_role: role, p_permissions: perms, p_is_active: true,
    p_full_name: fullName || null, p_department: department || null,
    p_reason: "Added by email from Users & Permissions" + (password ? " (password set by Admin)" : " (signs in with Google)"),
  });
  if (saveErr) return reply(200, { user_id: id, warning: "The login was made, but its access was not saved: " + saveErr.message + " Open the person and save again." });
  return reply(200, { user_id: id });
});
