-- =====================================================================
-- DEPL ERP · PHASE 0 · MOVE 4 — Portal card addresses
-- Additive: one new column on adm.modules, three card updates, one new card.
-- Writers of adm.modules: only this migration (no RPC or screen writes it).
-- =====================================================================

-- Where a card opens. Either a full https address (another app) or a path on this site.
alter table adm.modules add column if not exists url text;
alter table adm.modules drop constraint if exists modules_url_check;
alter table adm.modules add constraint modules_url_check
  check (url is null or url ~ '^https://[a-z0-9.-]+(/[^\s]*)?$' or url ~ '^/[A-Za-z0-9/_.-]*$');

-- Admin screen lives next to the portal.
update adm.modules set url = '/depl-admin.html' where module_key = 'admin';

-- Manav and Kartavya open the existing apps until Phase 6 rebuilds them at the same addresses.
update adm.modules set url = 'https://hrms.dynamicengineers.me', is_live = true,
       description = 'HRMS Lite (moves into the ERP in Phase 6)'
 where module_key = 'hr';
update adm.modules set url = 'https://task.dynamicengineers.me', is_live = true,
       description = 'Tasks and workflow (Domebox Lite; moves into the ERP in Phase 6)'
 where module_key = 'acc';

-- The frozen MAX ERP prototype, reachable from the portal until Phase 2 replaces it.
insert into adm.modules (module_key, display_name, description, icon, sort_order, is_live, url, actions)
values ('maxerp', 'MAX ERP (old)', 'Prototype: IMS, Full Kitting, purchase, stores', '🗂️', 15, true, '/modules/erp/', array['view'])
on conflict (module_key) do nothing;
