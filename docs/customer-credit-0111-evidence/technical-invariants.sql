select
 (select enabled from elara_scheduler.configuration where singleton) monthly_coordinator_enabled,
 (select value_json from public.app_settings where setting_key='operations.late_start_limit_enabled' and setting_scope='operations' and scope_reference_id is null and is_active) late_start_limit_enabled,
 exists(select 1 from pg_extension where extname='pg_cron') cron_installed,
 (select count(*)::integer from public.settlements s join elara_private.operation_origin o on o.table_name='settlements' and o.row_id=s.id and o.origin='qa' where s.lifecycle_version=1) historical_qa_settlements,
 (select count(*)::integer from public.driver_cash_source_allocations a join public.settlements s on s.id=a.settlement_id where s.lifecycle_version=1) historical_offsets;
