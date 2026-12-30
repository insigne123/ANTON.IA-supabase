const DISPATCH_KEY = /^[A-Za-z0-9._:-]{12,200}$/;

/** The image loaded this soon after sending is a mail filter checking the message, not the person reading it. */
const FILTER_MS = 60_000;
/** The sender going through «Enviados» loads the images of several emails in a row, one every second or two. */
const SENT_FOLDER_MS = 20_000;

export async function recordDispatchTrackingEvent(client: any, input: { dispatchKey: string; kind: 'email_opened' | 'email_clicked'; destination?: string | null; now?: number }) {
  const key = String(input.dispatchKey || '').trim();
  if (!DISPATCH_KEY.test(key)) return { tracked: false as const };
  let query = client.from('outbound_dispatches').select('id,organization_id,user_id,provider,provider_message_id,status,metadata,completed_at').eq('status', 'sent');
  query = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(key) ? query.eq('id', key) : query.eq('idempotency_key', key);
  const dispatchResult = await query.maybeSingle();
  if (dispatchResult.error || !dispatchResult.data?.provider_message_id) return { tracked: false as const };
  const dispatch = dispatchResult.data;
  const at = input.now ?? Date.now();
  if (input.kind === 'email_opened' && at - Date.parse(String(dispatch.completed_at)) < FILTER_MS) return { tracked: false as const };
  // Rarely a send has two contact rows (its history was repaired twice): the first one keeps the open.
  const contactResult = await client.from('contacted_leads').select('id,lead_id,mission_id,provider,thread_key,opened_at,click_count,engagement_score,last_interaction_at')
    .eq('organization_id', dispatch.organization_id).eq('user_id', dispatch.user_id).eq('message_id', dispatch.provider_message_id).order('created_at').limit(1).maybeSingle();
  if (contactResult.error || !contactResult.data) return { tracked: false as const };
  const contact = contactResult.data;
  const now = new Date(at).toISOString();
  const previousInteractionAt = contact.last_interaction_at || null;
  const update = input.kind === 'email_opened'
    ? (!contact.opened_at ? { opened_at: now, last_interaction_at: now, last_update_at: now } : null)
    : { click_count: Number(contact.click_count || 0) + 1, clicked_at: now, last_interaction_at: now, last_update_at: now };
  if (update) {
    const updateQuery = client.from('contacted_leads').update(update).eq('id', contact.id).eq('organization_id', dispatch.organization_id);
    const saved = input.kind === 'email_opened'
      ? await updateQuery.is('opened_at', null).select('id').maybeSingle()
      : await updateQuery;
    if (saved.error) return { tracked: false as const };
    if (input.kind === 'email_opened' && !saved.data) return { tracked: true as const, contactedId: contact.id, firstOpen: false };
    const event = await client.from('email_events').insert({
      organization_id: dispatch.organization_id, mission_id: contact.mission_id || null,
      contacted_id: contact.id, lead_id: contact.lead_id || null, provider: contact.provider,
      event_type: input.kind, event_source: 'dispatch_tracking', event_at: now,
      thread_key: contact.thread_key || null, message_id: dispatch.provider_message_id,
      meta: { dispatchId: dispatch.id, trackingMethod: input.kind === 'email_opened' ? 'pixel' : 'redirect',
        ...(input.kind === 'email_opened' ? { senderId: dispatch.user_id, previousInteractionAt } : {}), ...(input.destination ? { destination: input.destination } : {}) },
    });
    if (event.error) console.error('[tracking] event insert failed', event.error);
    else if (input.kind === 'email_opened' && await undoSenderOpens(client, dispatch, at)) return { tracked: false as const };
  }
  return { tracked: true as const, contactedId: contact.id, firstOpen: input.kind === 'email_opened' && !contact.opened_at };
}

/**
 * The copy in «Enviados» carries the same image, so the sender reading their own emails looks like the recipients opening them (the
 * first day, 10 of 14 opens were one person going down that folder). Emails of one sender to different companies opened seconds apart
 * are theirs: those opens are undone, so a real one can still be recorded, and kept as `sender_opened` to recognise the next ones.
 */
async function undoSenderOpens(client: any, dispatch: { organization_id: string; user_id: string }, at: number) {
  const recent = await client.from('email_events').select('id,contacted_id,event_type,event_at,meta').eq('organization_id', dispatch.organization_id)
    .eq('event_source', 'dispatch_tracking').in('event_type', ['email_opened', 'sender_opened']).eq('meta->>senderId', dispatch.user_id)
    .gte('event_at', new Date(at - SENT_FOLDER_MS).toISOString()).limit(100);
  const events: any[] = recent.error ? [] : recent.data || [];
  if (events.length < 2) return false;
  const people = await client.from('contacted_leads').select('id,email').in('id', [...new Set(events.map(event => event.contacted_id))]);
  // By company: one person may open two emails of the same conversation, or two colleagues the same message.
  const companies = new Set(((people.error ? [] : people.data || []) as Array<{ email?: string | null }>).map(person => String(person.email || '').toLowerCase().split('@')[1]).filter(Boolean));
  if (companies.size < 2) return false;
  for (const event of events.filter(value => value.event_type === 'email_opened')) {
    await client.from('email_events').update({ event_type: 'sender_opened' }).eq('id', event.id);
    await client.from('contacted_leads').update({ opened_at: null, last_interaction_at: event.meta?.previousInteractionAt || null })
      .eq('id', event.contacted_id).eq('organization_id', dispatch.organization_id).eq('opened_at', event.event_at);
  }
  return true;
}
