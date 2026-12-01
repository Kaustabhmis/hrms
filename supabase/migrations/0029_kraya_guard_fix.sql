-- =====================================================================
-- Fix: kraya.tg_guard referenced table-specific columns in one combined condition, which
-- PL/pgSQL cannot plan for other tables. Each table's check is now in its own IF block.
-- =====================================================================
create or replace function kraya.tg_guard() returns trigger language plpgsql set search_path = kraya, public as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('app.zztest_sweep', true) = 'on' then return old; end if;
    if tg_table_name in ('po_lines','grn_lines') then return old; end if;    -- only the draft reconcile RPCs can reach these
    raise exception 'Purchase documents are never deleted. Cancel them with a reason instead.';
  end if;
  if tg_table_name = 'po' then
    if (new.po_no, new.created_by, new.created_on) is distinct from (old.po_no, old.created_by, old.created_on) then
      raise exception 'PO number, maker and creation time cannot be changed';
    end if;
  elsif tg_table_name = 'grn' then
    if (new.grn_no, new.created_by, new.created_on, new.gate_pass_id) is distinct from (old.grn_no, old.created_by, old.created_on, old.gate_pass_id) then
      raise exception 'GRN number, maker, creation time and gate pass cannot be changed';
    end if;
  elsif tg_table_name = 'indents' then
    if (new.indent_no, new.raised_by, new.raised_on, new.item_id, new.qty) is distinct from (old.indent_no, old.raised_by, old.raised_on, old.item_id, old.qty) then
      raise exception 'An indent cannot be changed after raising. Cancel it and raise a new one.';
    end if;
  end if;
  return new;
end $$;
revoke execute on function kraya.tg_guard() from public, anon, authenticated;
