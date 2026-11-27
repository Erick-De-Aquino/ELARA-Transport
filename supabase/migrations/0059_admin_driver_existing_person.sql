-- Additive contract only. No provisioning, role assignment, backfill or rollout activation.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.admin_create_driver_for_existing_person(
 p_request_id uuid,p_person_id uuid,p_reason text,
 p_driver_type text default 'internal_driver',p_license_expiration date default null,
 p_observations text default null)
returns jsonb language plpgsql volatile security definer set search_path=pg_catalog as $$
declare a uuid; u public.app_users%rowtype; p public.persons%rowtype; d public.drivers%rowtype;
 args jsonb; receipt jsonb; result jsonb; reason text:=nullif(btrim(p_reason),'');
 kind text:=lower(btrim(p_driver_type)); notes text:=nullif(btrim(p_observations),'');
begin
 -- Same control-plane order as 0057/0051; a real Auth session is mandatory.
 a:=elara_private.user_admin_lock();
 if not elara_private.operation_scope_enabled() then
  raise exception 'REAL operation must be active.' using errcode='23514'; end if;
 if p_person_id is null or reason is null or length(reason)>1000
  or kind is null or kind not in('internal_driver','external_collaborator')
  or length(notes)>4000 or p_license_expiration<current_date then
  raise exception 'Valid person, reason, driver type and license required.' using errcode='22023'; end if;
 args:=jsonb_build_object('person_id',p_person_id,'reason',reason,'driver_type',kind,
  'license_expiration',p_license_expiration,'observations',notes);
 receipt:=elara_private.catalog_request('admin_driver_existing_person_created',p_request_id,args);
 -- Lock identity dependencies even on replay; never revive a revoked identity.
 select * into u from public.app_users where person_id=p_person_id for update;
 if not found or u.status<>'active' then
  raise exception 'Active existing application identity required.' using errcode='23514'; end if;
 perform 1 from auth.users au where au.id=u.auth_user_id
  and to_jsonb(au)->>'deleted_at' is null
  and not coalesce((to_jsonb(au)->>'is_anonymous')::boolean,false)
  and coalesce((to_jsonb(au)->>'banned_until')::timestamptz,'-infinity'::timestamptz)<=now() for share;
 if not found then raise exception 'Unavailable Auth identity.' using errcode='23514'; end if;
 select * into p from public.persons where id=p_person_id for share;
 if not found or p.status<>'active' or not exists(select 1 from elara_private.operation_origin
  where table_name='persons' and row_id=p_person_id and origin='real') then
  raise exception 'Active REAL person required.' using errcode='23514'; end if;
 if not public.user_has_active_role(u.id,u.default_context)
  or exists(select 1 from public.user_roles where user_id=u.id and role_key='conductor'
   and (status<>'active' or starts_at>now() or (ends_at is not null and ends_at<=now())))
  or exists(select 1 from public.user_driver_links where user_id=u.id
   and (status<>'active' or started_at>now() or ended_at is not null)) then
  raise exception 'Revoked or inconsistent driver access requires separate review.' using errcode='23514'; end if;
 select * into d from public.drivers where person_id=p_person_id for update;
 if receipt is not null then
  if not found or d.id is distinct from (receipt->>'driver_id')::uuid
   or d.administrative_status<>'active' or d.inactive_at is not null
   or not elara_private.operation_row_visible('drivers',d.id) then
   raise exception 'Previously created driver is no longer eligible.' using errcode='23514'; end if;
  return receipt;
 end if;
 if found or exists(select 1 from public.user_driver_links where user_id=u.id) then
  raise exception 'Existing driver/profile requires review; no adoption or replacement.' using errcode='23505'; end if;
 insert into public.drivers(person_id,driver_type,administrative_status,availability_preference,
  license_expiration,observations,created_by,updated_by,status_changed_by)
 values(p.id,kind,'active','unavailable',p_license_expiration,notes,a,a,a) returning * into d;
 if not exists(select 1 from elara_private.operation_origin where table_name='drivers' and row_id=d.id and origin='real') then
  raise exception 'REAL driver classification failed.' using errcode='23514'; end if;
 result:=jsonb_build_object('person_id',p.id,'driver_id',d.id,'driver_human_code',d.human_code,
  'administrative_status',d.administrative_status,'availability_preference',d.availability_preference);
 perform elara_private.catalog_audit('admin_driver_existing_person_created','insert','drivers',d.id,d.human_code,
  null,jsonb_build_object('person_id',p.id,'driver_type',kind,'administrative_status',d.administrative_status),
  reason,p_request_id,args,result);
 perform elara_private.user_admin_actor();
 return result;
end $$;
alter function public.admin_create_driver_for_existing_person(uuid,uuid,text,text,date,text) owner to postgres;
revoke all on function public.admin_create_driver_for_existing_person(uuid,uuid,text,text,date,text) from public,anon,authenticated,service_role;
-- Targeted RPC grant, not table access. Effective Superadmin + live session enforced above.
grant execute on function public.admin_create_driver_for_existing_person(uuid,uuid,text,text,date,text) to authenticated;
comment on function public.admin_create_driver_for_existing_person(uuid,uuid,text,text,date,text)
 is '0059: active REAL existing identity -> driver only. Superadmin/live Auth required; no roles, links, Auth or financial writes. Receipt uses existing 0048 journal.';
commit;
