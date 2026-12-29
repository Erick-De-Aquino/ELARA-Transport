select
 (select count(*)::integer from elara_private.customer_collection_receipts_0110) receipts,
 (select count(*)::integer from elara_private.customer_credit_movements_0110) credit_movements,
 (select count(*)::integer from public.service_payments where collection_receipt_id is not null or cash_received_amount is not null) historical_payments_changed,
 (select count(*)::integer from pg_class where oid in ('elara_private.customer_collection_receipts_0110'::regclass,'elara_private.customer_credit_movements_0110'::regclass) and relrowsecurity and not has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE') and not has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE') and not has_table_privilege('service_role',oid,'SELECT,INSERT,UPDATE,DELETE')) private_tables_protected;
