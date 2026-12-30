'use client';

import { useEffect, useRef, useState } from 'react';
import { dropName, lacksResearch, needsLookup, shortDay, type DropItem } from '@/lib/lead-drops';
import { dropCredits } from '@/lib/lead-drop-call';
import { completeSavedContacts, completionSummary } from '@/lib/leads-workspace/complete-contacts';
import { enrichmentCreditReceipt } from '@/lib/leads-workspace/enrichment-provider';
import { supabaseService } from '@/lib/supabase-service';
import type { DropContactActions } from './DropContactCard';
import { useCreditPrices } from '@/context/CreditPricesContext';
import { creditsLabel } from '@/lib/credit-prices';

export type DropNotice = { ok: boolean; text: string } | null;
export type DropBulkRun = { done: number; total: number; mailing: boolean };

/**
 * What a signed-in person does with the contacts of a «Contacto del día», wherever the app shows them: its own page in «Buscar
 * prospectos» (LeadDropFlow) and, for a drop of several, the section of «Hoy» (TodayContacts, 13 Nov 2026). «Enriquecer» keeps the
 * contact as a saved one, looks its email up as any saved contact's (1 credit) and ties it back to the drop; `save` keeps those whose
 * email came with the search; the card's own steps (the emails changed by hand, «Aprobar y programar», whether it is useful) each
 * answer with the drop's contacts as they are now. «Para llamar» (src/lib/lead-drop-call.ts): the mobile with the email or after it,
 * and the script of the call, both asked to the server. `single`: the drop has one contact, and what is said speaks of one.
 */
export function useDropActions({ dropId, call, setItems, single, items }: {
  dropId: string | null; call: (path: string, init?: RequestInit) => Promise<Response>; setItems: (items: DropItem[]) => void; single: boolean;
  /** The contacts on screen: those that reached the person without their research get it on opening (server/lead-drop-late-research.ts). */
  items?: DropItem[];
}) {
  const cost = dropCredits(useCreditPrices());
  const [saving, setSaving] = useState(false);
  /** The contact whose email is being looked up. */
  const [enriching, setEnriching] = useState<string | null>(null);
  const [notice, setNotice] = useState<DropNotice>(null);
  /** «Enriquecer los N» on its way: how many are done, and whether the answer to the inbox is being sent. */
  const [bulk, setBulk] = useState<DropBulkRun | null>(null);

  const post = async (body: Record<string, unknown>) => {
    const response = await call(`/api/lead-drops/${encodeURIComponent(dropId || '')}`, { method: 'POST', body: JSON.stringify(body) });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(payload?.error || 'No pudimos guardarlo.'), { status: response.status });
    return payload;
  };
  // The research some contacts came without (19 Nov 2026): asked once per drop when the screen opens, while the person reads the
  // rest. Nothing is said if it fails: the contacts stay as they came, and the next visit tries again.
  const [researching, setResearching] = useState(false);
  const researched = useRef<string | null>(null);
  const shown = useRef(true);
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
  const lacking = Boolean(items?.some(item => lacksResearch(item)));
  useEffect(() => {
    if (!dropId || !lacking || researched.current === dropId) return;
    researched.current = dropId;
    setResearching(true);
    post({ action: 'research' }).then(body => { if (shown.current && Array.isArray(body?.items)) setItems(body.items); }).catch(() => null)
      .finally(() => { if (shown.current) setResearching(false); });
    // Once per drop: `post` and `setItems` are the caller's own each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropId, lacking]);
  // «Enriquecer y guardar»: kept as a saved contact, its email looked up as any saved contact's (1 credit), then tied to this drop.
  // `withPhone`: its mobile in the same lookup; the provider answers it minutes later, and the card shows it when it lands.
  const enrich = async (item: DropItem, withPhone = false) => {
    if (!dropId || saving || enriching) return;
    setEnriching(item.leadId); setNotice(null);
    try {
      const kept = await post({ action: 'keep', leadId: item.leadId });
      setItems(kept.items);
      if (kept.savedLeadId) return;
      const saved = (await supabaseService.getLeads()).find(lead => lead.id === kept.keptLeadId);
      if (!saved) throw new Error('Quedó guardado, pero no pudimos buscar su correo. Búscalo desde «Por escribir».');
      const completion = await completeSavedContacts([saved], { [saved.id]: withPhone ? 'email_phone' : 'email' });
      const linked = await post({ action: 'link', leadId: item.leadId });
      setItems(linked.items);
      const found = completion.moved.some(lead => lead.email);
      const phoneNote = withPhone && linked.linked ? ' Su teléfono llega en unos minutos: lo verás en «Llamada».' : '';
      setNotice(linked.linked && found
        ? { ok: true, text: `Listo: ya tienes su correo y quedó en «Por escribir».${phoneNote} ${enrichmentCreditReceipt(completion.consumed)}`.trim() }
        : linked.linked ? { ok: true, text: `Quedó en «Por escribir»: su correo sigue en búsqueda y aparecerá allí en unos minutos.${phoneNote}` }
        : { ok: false, text: completionSummary(completion).description });
    } catch (e) { setNotice({ ok: false, text: e instanceof Error ? e.message : 'No pudimos guardarlo.' }); }
    finally { setEnriching(null); }
  };
  const save = async (leadIds?: string[]) => {
    if (!dropId) return;
    setSaving(true); setNotice(null);
    try {
      const body = await post({ action: 'save', ...(leadIds ? { leadIds } : {}) });
      setItems(body.items);
      setNotice(body.expired ? { ok: false, text: single ? 'Este contacto venció: pasaron más de 30 días desde que lo encontramos.'
        : `${body.expired === 1 ? 'Un contacto venció' : `${body.expired} contactos vencieron`}: pasaron más de 30 días. Los demás quedaron en «Por escribir».` }
        : { ok: true, text: single ? 'Quedó en «Por escribir», con su correo. Para enviarle desde ANTON.IA, lo investigamos a fondo (toma unos minutos) y luego revisas el correo.'
          : body.saved === 1 ? 'Quedó en «Por escribir», con su correo.' : `Quedaron ${body.saved} en «Por escribir», con su correo.` });
    } catch (e) { setNotice({ ok: false, text: e instanceof Error ? e.message : 'No pudimos guardarlo.' }); }
    finally { setSaving(false); }
  };
  /**
   * «Enriquecer los N» (16 Nov 2026, the owner: the email's buttons lead into the app, so the app does what its page did): each
   * contact without an email is looked up by the server, one after another, and the answer goes to the person's inbox in the
   * conversation of the morning email (src/lib/server/lead-drop-ready.ts). A refusal the next one would get too (no credits, today's
   * quota) stops it there; anything else skips that contact and goes on.
   */
  const enrichAll = async (items: DropItem[], withPhone: boolean) => {
    if (!dropId || saving || enriching || bulk) return;
    const targets = items.filter(item => needsLookup(item));
    if (targets.length < 2) return;
    setNotice(null);
    let found = 0, consumed = 0, failed = 0, stopped: string | null = null;
    const missed: DropItem[] = [];
    for (let index = 0; index < targets.length; index++) {
      const item = targets[index];
      setBulk({ done: index, total: targets.length, mailing: false });
      setEnriching(item.leadId);
      try {
        const payload = await post({ action: 'enrich', leadId: item.leadId, ...(withPhone ? { phone: true } : {}) });
        if (Array.isArray(payload?.items)) setItems(payload.items);
        const lookup = payload?.lookup as { outcome: 'found' | 'pending' | 'not_found'; consumed: number } | undefined;
        consumed += Number(lookup?.consumed) || 0;
        if (lookup?.outcome === 'found') found++;
        else if (lookup?.outcome === 'not_found') missed.push(item);
      } catch (e) {
        if ([404, 409, 410, 429].includes(Number((e as { status?: number })?.status))) { stopped = e instanceof Error ? e.message : null; break; }
        failed++;
      }
    }
    setEnriching(null);
    let mailed = false;
    if (found) {
      setBulk({ done: targets.length, total: targets.length, mailing: true });
      const payload = await post({ action: 'ready', ...(withPhone ? { phone: true } : {}) }).catch(() => null);
      if (Array.isArray(payload?.items)) setItems(payload.items);
      mailed = Boolean(payload?.mailed);
    }
    setBulk(null);
    const stop = (item: DropItem) => { const name = dropName(item); return name.endsWith('.') ? name : `${name}.`; };
    const parts = [
      found ? `Listo: encontramos el correo de ${found === targets.length ? `tus ${found} contactos` : `${found} de ${targets.length}`} y quedaron en «Por escribir».` : stopped ? null : 'No encontramos el correo de ninguno.',
      found ? (mailed ? 'También te los enviamos a tu correo, con cada campaña lista para aprobar.' : 'Revisa aquí cada campaña y apruébala.') : null,
      found && withPhone ? 'Sus teléfonos llegan en unos minutos: los verás en «Llamada», con el guion de cada llamada.' : null,
      missed.length ? `Sin correo: ${missed.slice(0, -1).map(item => `${dropName(item)}, `).join('')}${stop(missed[missed.length - 1])}` : null,
      failed ? `${failed === 1 ? 'Una búsqueda no respondió' : `${failed} búsquedas no respondieron`}: inténtalas de nuevo desde su ficha.` : null,
      stopped ? `Nos detuvimos antes de terminar. ${stopped}` : null,
      enrichmentCreditReceipt(consumed) || null,
    ].filter(Boolean);
    setNotice({ ok: found > 0, text: parts.join(' ') });
  };
  // What a card does with its contact (DropContactCard): each answers with the drop's contacts as they are now.
  const act = async (body: Record<string, unknown>, failed: string) => {
    setNotice(null);
    try {
      const payload = await post(body);
      if (Array.isArray(payload?.items)) setItems(payload.items);
      return payload;
    } catch (e) { setNotice({ ok: false, text: e instanceof Error && e.message !== 'No pudimos guardarlo.' ? e.message : failed }); return null; }
  };
  const actions: DropContactActions = {
    enrich: (item, withPhone) => void enrich(item, withPhone),
    phone: async item => {
      const done = await act({ action: 'phone', leadId: item.leadId }, 'No pudimos buscar su teléfono. Inténtalo de nuevo.');
      const outcome = done?.phone?.outcome as 'found' | 'pending' | 'not_found' | undefined;
      if (!outcome) return;
      const receipt = enrichmentCreditReceipt(Number(done.phone.consumed) || 0);
      setNotice(outcome === 'found' ? { ok: true, text: `Listo: ya tienes el teléfono de ${dropName(item)}. ${receipt}`.trim() }
        : outcome === 'pending' ? { ok: true, text: `Buscando el teléfono de ${dropName(item)}: suele tardar unos minutos y aparece solo en «Llamada». Usa ${creditsLabel(cost.phone)}.` }
        : { ok: false, text: `No encontramos un teléfono para ${dropName(item)}. ${receipt}`.trim() });
    },
    script: async (item, fresh) => { await act({ action: 'script', leadId: item.leadId, ...(fresh ? { fresh: true } : {}) }, 'No pudimos preparar el guion. Inténtalo de nuevo.'); },
    refresh: async () => {
      if (!dropId) return;
      const response = await call(`/api/lead-drops/${encodeURIComponent(dropId)}`);
      const payload = await response.json().catch(() => null);
      if (response.ok && Array.isArray(payload?.items)) setItems(payload.items);
    },
    save: item => void save([item.leadId]),
    approve: async item => {
      const done = await act({ action: 'approve', leadId: item.leadId }, 'No pudimos programar la campaña. Inténtalo de nuevo.');
      if (!done?.campaign) return;
      const later = (done.schedule as string[]).slice(1).map(shortDay);
      setNotice({ ok: true, text: `Campaña de ${dropName(item)} programada desde ${done.provider}: el primer correo sale ${done.sends || 'en unos minutos'}${later.length
        ? ` y ${later.length === 1 ? 'el seguimiento' : 'los seguimientos'} ${later.length === 1 ? `el ${later[0]}` : `el ${later.slice(0, -1).join(', el ')} y el ${later[later.length - 1]}`}` : ''}. Se detiene si responde.` });
    },
    edit: async (item, emails) => {
      const done = await act({ action: 'edit', leadId: item.leadId, emails }, 'No pudimos guardar los correos. Inténtalo de nuevo.');
      if (done) setNotice({ ok: true, text: `Guardamos tus cambios en los correos de ${dropName(item)}.` });
      return Boolean(done);
    },
    feedback: async (item, useful, reason, wish) => { await act({ action: 'feedback', leadId: item.leadId, feedback: { useful, reason: reason ?? null, ...(wish !== undefined ? { wish } : {}) } }, 'No pudimos guardar tu opinión. Inténtalo de nuevo.'); },
  };
  return { saving, enriching, notice, setNotice, enrich, enrichAll, bulk, save, actions, researching };
}
