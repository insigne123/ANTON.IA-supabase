-- Gestor de Oportunidades (21 dic 2026): a member an owner or admin lets see and work every opportunity of the organization,
-- without being an administrator of it (no «Administración», no credits, no people). The grant is the row this organization's
-- admins already write from «Administración › Personas» (commercial_opportunity_members, Plan 15), which the workspace had
-- stopped reading: with the workspace on, a member saw only the opportunities they were assigned to. On this day the table
-- held one row, of an admin, so nobody's access changes with this migration.
create or replace function public.opportunity_manages(p_org uuid, p_user uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select exists(select 1 from public.organization_members m where m.organization_id=p_org and m.user_id=p_user
    and (m.role in ('admin','owner') or exists(select 1 from public.commercial_opportunity_members g
      where g.organization_id=p_org and g.user_id=p_user)));
$function$;
revoke all on function public.opportunity_manages(uuid, uuid) from public, anon, authenticated;
grant execute on function public.opportunity_manages(uuid, uuid) to service_role;

create or replace function public.opportunity_can_read(p_org uuid, p_user uuid, p_opportunity uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select exists(select 1 from public.organization_members m where m.organization_id=p_org and m.user_id=p_user
    and (public.opportunity_manages(p_org, p_user) or exists(select 1 from public.opportunity_participants p
      where p.organization_id=p_org and p.opportunity_id=p_opportunity and p.user_id=p_user)))
    and exists(select 1 from public.commercial_opportunities o where o.organization_id=p_org and o.id=p_opportunity);
$function$;

create or replace function public.opportunity_claim_job()
 returns setof opportunity_jobs
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_id uuid;
begin
 select j.id into v_id from public.opportunity_jobs j where (j.state in ('queued','waiting') or (j.state='running' and j.lease_until<now()))
  and j.attempts<100 and (j.state<>'waiting' or j.updated_at<now()-interval '45 seconds')
  and exists(select 1 from public.organization_members m where m.organization_id=j.organization_id and m.user_id=j.requested_by
    and (public.opportunity_manages(j.organization_id, j.requested_by) or j.kind='assistant' or (j.opportunity_id is not null and public.opportunity_can_read(j.organization_id,j.requested_by,j.opportunity_id))))
 order by case j.kind when 'chat' then 0 when 'assistant' then 0 when 'research' then 1 when 'criteria' then 2 else 3 end,j.updated_at,j.created_at for update skip locked limit 1;
 if v_id is null then return; end if;
 return query update public.opportunity_jobs set state='running',lease_token=gen_random_uuid(),lease_until=now()+interval '5 minutes',attempts=attempts+1,updated_at=now()
  where id=v_id returning *;
end $function$;

create or replace function public.opportunity_workspace_counts(p_org uuid, p_user uuid, p_query text, p_kinds text[], p_terms text[], p_biddable boolean)
 returns table(stage text, evaluation text, total bigint)
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
 with viewer as materialized (select public.opportunity_manages(p_org, p_user) as admin from public.organization_members m where m.organization_id=p_org and m.user_id=p_user limit 1),
  words as (select '%'||left(replace(replace(coalesce(p_query,''),'%',''),'_',''),200)||'%' as query,
   array(select '%'||left(replace(replace(t,'%',''),'_',''),80)||'%' from unnest(coalesce(p_terms,'{}'::text[])) t) as terms)
 select case when coalesce(w.state,'unassigned')='unassigned' then 'open' else w.state end,
  coalesce(o.data->>'evaluation',case when o.kind='private' then 'review' end),count(*)
 from public.commercial_opportunities o cross join words s
  left join public.opportunity_work w on w.organization_id=o.organization_id and w.opportunity_id=o.id
 where o.organization_id=p_org and exists(select 1 from viewer)
  and ((select admin from viewer) or exists(select 1 from public.opportunity_participants p where p.organization_id=p_org and p.opportunity_id=o.id and p.user_id=p_user))
  and (coalesce(cardinality(p_kinds),0)=0 or o.kind=any(p_kinds))
  and (not coalesce(p_biddable,false) or coalesce(w.state,'unassigned')<>'unassigned' or o.deadline_at is null or o.deadline_at>now())
  and (coalesce(p_query,'')='' or o.title ilike s.query or o.company_name ilike s.query or o.buyer_name ilike s.query)
  and (cardinality(s.terms)=0 or o.title ilike any(s.terms) or coalesce(o.data->'summary'->>'text','') ilike any(s.terms))
 group by 1,2;
$function$;

create or replace function public.opportunity_workspace_page(p_org uuid, p_user uuid, p_stages text[], p_evaluations text[], p_query text, p_kinds text[], p_terms text[], p_biddable boolean, p_sort text, p_limit integer, p_offset integer)
 returns setof commercial_opportunities
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
 with viewer as materialized (select public.opportunity_manages(p_org, p_user) as admin from public.organization_members m where m.organization_id=p_org and m.user_id=p_user limit 1),
  words as (select '%'||left(replace(replace(coalesce(p_query,''),'%',''),'_',''),200)||'%' as query,
   array(select '%'||left(replace(replace(t,'%',''),'_',''),80)||'%' from unnest(coalesce(p_terms,'{}'::text[])) t) as terms)
 select o.* from public.commercial_opportunities o cross join words s
  left join public.opportunity_work w on w.organization_id=o.organization_id and w.opportunity_id=o.id
 where o.organization_id=p_org and exists(select 1 from viewer)
  and ((select admin from viewer) or exists(select 1 from public.opportunity_participants p where p.organization_id=p_org and p.opportunity_id=o.id and p.user_id=p_user))
  and (coalesce(cardinality(p_stages),0)=0 or (case when coalesce(w.state,'unassigned')='unassigned' then 'open' else w.state end)=any(p_stages))
  and (coalesce(cardinality(p_evaluations),0)=0 or coalesce(o.data->>'evaluation',case when o.kind='private' then 'review' end)=any(p_evaluations))
  and (coalesce(cardinality(p_kinds),0)=0 or o.kind=any(p_kinds))
  and (not coalesce(p_biddable,false) or coalesce(w.state,'unassigned')<>'unassigned' or o.deadline_at is null or o.deadline_at>now())
  and (coalesce(p_query,'')='' or o.title ilike s.query or o.company_name ilike s.query or o.buyer_name ilike s.query)
  and (cardinality(s.terms)=0 or o.title ilike any(s.terms) or coalesce(o.data->'summary'->>'text','') ilike any(s.terms))
 order by case when p_sort='deadline' then o.deadline_at end asc nulls last,case when p_sort='amount' then o.amount end desc nulls last,
  case when p_sort='recent' then coalesce(w.updated_at,o.updated_at) end desc nulls last,o.score desc,o.updated_at desc,o.id
 limit least(greatest(coalesce(p_limit,100),0),600) offset least(greatest(coalesce(p_offset,0),0),100000);
$function$;

-- The six functions that ask is_organization_admin() whether someone manages «Oportunidades» (assigning, the budget of a job,
-- saving what a search found, and the three list views) ask opportunity_manages() instead. Each is rewritten from its own
-- current definition, so nothing else in it changes; the check below fails the migration if any of them still asks the old one.
do $migration$
declare
  v_function record;
begin
  for v_function in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('opportunity_assign', 'opportunity_budget_reserve', 'opportunity_persist_candidates',
      'opportunity_workspace_list', 'opportunity_workspace_list_kinds', 'opportunity_workspace_list_terms')
  loop
    execute replace(pg_get_functiondef(v_function.oid), 'public.is_organization_admin(', 'public.opportunity_manages(');
  end loop;
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'opportunity%' and pg_get_functiondef(p.oid) like '%is_organization_admin(%'
  ) then
    raise exception 'An opportunity function still asks is_organization_admin()';
  end if;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('opportunity_assign', 'opportunity_budget_reserve', 'opportunity_persist_candidates',
        'opportunity_workspace_list', 'opportunity_workspace_list_kinds', 'opportunity_workspace_list_terms')
        and pg_get_functiondef(p.oid) like '%opportunity_manages(%') <> 6 then
    raise exception 'Not every opportunity function asks opportunity_manages()';
  end if;
end
$migration$;

notify pgrst, 'reload schema';
