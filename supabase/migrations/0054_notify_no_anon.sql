-- Notifications are for signed-in people only. Supabase's default privileges had also granted EXECUTE
-- to anon on the 0052 functions (they returned nothing without a login, but should not be callable).
revoke execute on function public.maxerp_notify(jsonb) from anon;
revoke execute on function public.maxerp_my_notifications(integer) from anon;
revoke execute on function public.maxerp_notify_read(bigint[]) from anon;
revoke execute on function app.can_open_any() from anon, authenticated;
