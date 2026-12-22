-- The follow-ups of a campaign never left in an organization with collaboration on (22 dic 2026). With
-- organizations.collaboration_v1_enabled, claiming a dispatch checks the organization's thread with that recipient. The first
-- email of a bulk campaign opens it; its follow-up found the thread active, without a campaign (a bulk campaign is not in
-- active_campaign_id) and without a saved lead («Por escribir» keeps none), and was refused as somebody else's contact: «This
-- recipient already has an active commercial thread.» Every follow-up to such a contact failed that way before reaching the provider.
-- Now a dispatch of a bulk campaign goes on in a thread where that same campaign, of the same person, already sent an email.
-- Everything else the claim checks stays: another member's thread, another campaign's, a closed or a suppressed one, a reservation.
-- What was refused before stays refused: nothing is sent again by this migration.
do $migration$
declare
  v_definition text := pg_get_functiondef('public.claim_outbound_dispatch_sending_v2(uuid, timestamptz, integer)'::regprocedure);
  v_before constant text := 'and (v_thread.active_lead_id is null or v_thread.active_lead_id is distinct from v_lead_id) then';
  v_after constant text := 'and (v_thread.active_lead_id is null or v_thread.active_lead_id is distinct from v_lead_id)
          and not (v_dispatch.idempotency_key like ''bulk:%'' and exists (
            select 1 from public.outbound_dispatches prior
            where prior.organization_id = v_dispatch.organization_id
              and prior.contact_thread_id = v_thread.id
              and prior.user_id = v_dispatch.user_id
              and prior.id <> v_dispatch.id
              and prior.status = ''sent''
              and prior.idempotency_key like ''bulk:%''
              and split_part(prior.idempotency_key, '':'', 2) = split_part(v_dispatch.idempotency_key, '':'', 2)
          )) then';
begin
  if (length(v_definition) - length(replace(v_definition, v_before, ''))) <> length(v_before) then
    raise exception 'claim_outbound_dispatch_sending_v2 is not the definition this migration expects';
  end if;
  execute replace(v_definition, v_before, v_after);
end
$migration$;
