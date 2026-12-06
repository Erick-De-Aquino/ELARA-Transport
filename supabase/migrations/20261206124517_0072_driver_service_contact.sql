-- LOCAL additive proposal. No customer/person table grants or business writes.
begin;
create function public.get_driver_service_contact(p_service_id uuid,p_assignment_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare d uuid;customer_person uuid;passenger record;contact text;source text;
begin
 perform public.require_current_app_user();
 d:=public.rls_current_driver_id();
 if d is null or not elara_private.operation_scope_enabled() then
  raise exception 'Current authorized conductor required.' using errcode='42501';end if;
 select c.person_id into customer_person from elara_scoped.services s
 join elara_scoped.service_assignments a on a.service_id=s.id
 join elara_scoped.customers c on c.id=s.customer_id
 where s.id=p_service_id and s.deleted_at is null and s.operational_status in('pending','confirmed','in_progress')
  and a.id=p_assignment_id and a.driver_id=d and a.ended_at is null and a.assignment_status='accepted';
 if not found then raise exception 'Current accepted assignment required.' using errcode='42501';end if;
 -- A named passenger's contact takes precedence. The customer's phone is explicitly
 -- labelled as a customer contact, never asserted to belong to a different passenger.
 select p.phone,person.phone person_phone into passenger from elara_scoped.service_passengers p
 left join elara_scoped.persons person on person.id=p.person_id
 where p.service_id=p_service_id and (
  (p.is_primary and (select count(*) from elara_scoped.service_passengers x where x.service_id=p_service_id and x.is_primary)=1)
  or (select count(*) from elara_scoped.service_passengers x where x.service_id=p_service_id)=1
 ) order by p.is_primary desc,p.created_at,p.id limit 1;
 if found then
  contact:=coalesce(nullif(btrim(passenger.phone),''),nullif(btrim(passenger.person_phone),''));
  if contact is not null then source:='passenger';end if;
 end if;
 if contact is null and customer_person is not null then
  select nullif(btrim(p.phone),'') into contact from elara_scoped.persons p where p.id=customer_person;
  if contact is not null then source:='customer';end if;
 end if;
 return jsonb_build_object('assignment_id',p_assignment_id,'phone',contact,'source',source);
end $$;
revoke all on function public.get_driver_service_contact(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_driver_service_contact(uuid,uuid) to authenticated;
commit;
