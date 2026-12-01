-- =====================================================================
-- Read views for the Gate and Kraya screens (security_invoker: the reader's own access rules apply).
-- =====================================================================
create or replace view gate.v_passes with (security_invoker = true) as
select g.*, p.name as party_name, p.gstin as party_gstin,
       (select h.grn_no from kraya.grn h where h.id = g.closed_by_id) as closed_by_no,
       (select count(*) from gate.pass_lines l where l.pass_id = g.id) as lines
from gate.passes g join core.parties p on p.id = g.party_id;

create or replace view kraya.v_grn with (security_invoker = true) as
select h.*, v.name as vendor_name, g.pass_no, g.vehicle_no, g.wb_net_kg,
       (select count(*) from kraya.grn_lines l where l.grn_id = h.id) as lines,
       (select round(sum(l.qty * l.rate), 2) from kraya.grn_lines l where l.grn_id = h.id) as grn_value
from kraya.grn h join core.parties v on v.id = h.vendor_id join gate.passes g on g.id = h.gate_pass_id;

create or replace view kraya.v_grn_lines with (security_invoker = true) as
select l.*, i.code, i.name, i.uom, p.po_no, pl.qty as po_qty
from kraya.grn_lines l join core.items i on i.id = l.item_id join kraya.po_lines pl on pl.id = l.po_line_id join kraya.po p on p.id = pl.po_id;

create or replace view kraya.v_indents with (security_invoker = true) as
select n.*, i.code, i.name, i.uom, (select p.po_no from kraya.po_lines pl join kraya.po p on p.id = pl.po_id where pl.id = n.po_line_id) as po_no
from kraya.indents n join core.items i on i.id = n.item_id;

grant select on gate.v_passes, kraya.v_grn, kraya.v_grn_lines, kraya.v_indents to authenticated;
notify pgrst, 'reload schema';
