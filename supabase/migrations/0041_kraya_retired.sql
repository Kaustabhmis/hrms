-- Kraya retired: buying is in MAX ERP (applied directly).
update adm.modules set is_live = false, description = 'Retired — buying is in MAX ERP (Purchase Orders, Receipts, Invoices)' where module_key = 'kraya';
