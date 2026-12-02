/* MAX ERP — which database to use.
   The project the DEPL portal runs on ("Skill Matrix", Sydney). The key is the
   public anon key the portal pages already ship; access is decided by the
   database (adm.users + app.has_perm('maxerp', …)), not by this file.
   Remove this file, or set MAXDB_FORCE_LOCAL before it, to run in browser-only mode. */
window.MAXERP_SUPABASE = {
  url: "https://nmoajpbkcvcxuplojhtp.supabase.co",
  key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5tb2FqcGJrY3ZjeHVwbG9qaHRwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM1ODkzMTQsImV4cCI6MjA5OTE2NTMxNH0.40rFu6ajun-5uo808QeNRcF1Q_tvUs1y3onN344jFEY",
  portal: "/depl-portal.html"
};
