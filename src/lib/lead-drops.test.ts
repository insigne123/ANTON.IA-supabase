import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_DROP_PLAN, levelCaps, pairReplacements, sparesFor, levelShares, titleLevel, accountsLine, assignDrops, companyDropCriteria, companyKey, companyKeys, criteriaKey, departmentLabel, dropAppHref, dropBulkHref, dropCampaignMessages, dropContactHref, dropInitials, dropTint, dropDay, dropEmailSection, dropSchedule, shortDay, dropFit, fitWithIndustry, dropHabits, dropHref, dropPlanOf, followHabits, dropSubject, dropThreadSubject, dropWorkspaces, exploreSlots, groupByDropSize, personDropPlanOf, planOfPerson, foreignDomain, groupDropPeople, inferCriteria, nextDropDay, personDropCriteria, pickRankedDrops, placeLabel, researchFacts, seniorityLabel, tidyCompany, tidyTitle, whyText, withoutSourceTalk, type DropCandidate, type DropCriteria, type DropScore } from './lead-drops';

const criteria: DropCriteria = { titles: ['Gerente de Personas'], industries: ['retail'], locations: ['Chile'], sizes: [], source: 'perfil' };
const candidate = (id: string, company: string, extra: Partial<DropCandidate> = {}): DropCandidate => ({
  leadId: `lf_${id.padStart(24, '0')}`, name: `Persona ${id}`, title: 'Gerente de Personas', company, domain: `${company.toLowerCase().replace(/\s/g, '')}.cl`,
  industry: 'Retail', size: 300, city: 'Santiago', hasEmail: true, hasPhone: false, emailKey: `p${id}@${company.toLowerCase().replace(/\s/g, '')}.cl`, linkedinKey: null, about: null, ...extra,
});
const none = () => ({ emails: new Set<string>(), linkedins: new Set<string>(), leadIds: new Set<string>() });

test('the contact of the day goes out on Tuesdays, Wednesdays and Fridays, in Chile', () => {
  assert.deepEqual(['19', '20', '21', '22', '23'].map(day => dropDay(new Date(`2026-10-${day}T12:00:00.000Z`))), [false, true, true, false, true]);
  // Saturday 00:30 in Chile is still Friday 03:30Z: the day is Chile's.
  assert.equal(dropDay(new Date('2026-10-24T03:30:00.000Z')), false);
  assert.deepEqual(['20', '21', '22', '23', '24', '26'].map(day => nextDropDay(new Date(`2026-10-${day}T15:00:00.000Z`))),
    ['mañana', 'el viernes', 'mañana', 'el martes', 'el martes', 'mañana']);
});

test('no recommended contacts on a holiday, and the next day said is a working one', () => {
  const daily = { size: 6, weekdays: [1, 2, 3, 4, 5] };
  // 8 Dec 2026 is a Tuesday, 25 Dec and 1 Jan are Fridays.
  assert.deepEqual(['2026-12-07', '2026-12-08', '2026-12-24', '2026-12-25', '2027-01-01'].map(day => dropDay(new Date(`${day}T15:00:00.000Z`), daily)), [true, false, true, false, false]);
  assert.deepEqual(['2026-12-07', '2026-12-24', '2026-12-31'].map(day => nextDropDay(new Date(`${day}T15:00:00.000Z`), daily)), ['el miércoles', 'el lunes', 'el lunes']);
});

test('one customer per company: its ficha, else the one most of the team declared, else what the team saved', () => {
  const people = { roles: 'Gerente de Personas, Jefe de RR. HH.', industries: 'retail', locations: '', size: '51-200' };
  const ops = { roles: 'Gerente de Operaciones', industries: 'minería' };
  assert.deepEqual(companyDropCriteria({ roles: 'Jefe de Seguridad', industries: 'minería', locations: 'Chile, Perú' }, [people, people], []),
    { titles: ['Jefe de Seguridad'], industries: ['minería'], locations: ['Chile', 'Perú'], sizes: [], source: 'empresa' }, 'the ficha wins over the team');
  assert.deepEqual(companyDropCriteria(null, [ops, people, {}, { ...people, roles: 'jefe de rr. hh., gerente de personas' }], []),
    { titles: ['Gerente de Personas', 'Jefe de RR. HH.'], industries: ['retail'], locations: ['Chile'], sizes: ['51,200'], source: 'equipo' }, 'the one most declared, written either way');
  assert.equal(companyDropCriteria({ roles: '', industries: '' }, [ops, people], [])?.titles[0], 'Gerente de Operaciones', 'on a tie, the first (admins come first)');
  const saved = [...Array(4).fill({ title: 'Jefe de Seguridad', industry: 'Minería' }), { title: 'Gerente General', industry: 'Retail' }];
  assert.deepEqual(companyDropCriteria(null, [{}], saved), { titles: ['Jefe de Seguridad', 'Gerente General'], industries: ['Minería', 'Retail'], locations: ['Chile'], sizes: [], source: 'contactos' });
  assert.equal(inferCriteria(saved.slice(0, 4)), null, 'too few contacts to say what the team looks for');
  assert.equal(companyDropCriteria(null, [], []), null);
});

test('people with the same customer share one search', () => {
  const a = companyDropCriteria({ roles: 'Gerente de Personas, Jefe de RR. HH.', industries: 'Retail' }, [], [])!;
  const b = companyDropCriteria({ roles: 'jefe de rr. hh., gerente de personas', industries: 'retail' }, [], [])!;
  assert.equal(criteriaKey(a), criteriaKey(b));
  assert.notEqual(criteriaKey(a), criteriaKey({ ...a, locations: ['Perú'] }));
});

test('similar customers share a search; a different area or country gets its own (29 oct)', () => {
  const company = companyDropCriteria({ roles: 'Gerente de Personas, Jefe de Reclutamiento y Selección', industries: 'Retail, Minería', locations: 'Chile' }, [], [])!;
  const of = (own: Record<string, string> | null) => personDropCriteria(own, company)!;
  const groups = groupDropPeople([
    { id: 'ana', criteria: of(null) },
    { id: 'leo', criteria: of({ roles: 'Gerentes de RRHH, Gerente de Personas', industries: 'retail, minería, construcción', locations: 'Chile, Perú' }) },
    { id: 'mau', criteria: of({ roles: 'Gerente de Facility, Gerente de Infraestructura', industries: 'Retail', locations: 'Chile' }) },
    { id: 'kri', criteria: of({ roles: 'Jefe de Reclutamiento y Selección', industries: 'Retail', locations: 'Perú' }) },
    { id: 'sin', criteria: of(null) },
  ], 5);
  assert.deepEqual(groups.map(group => group.people), [['ana', 'sin', 'leo'], ['mau'], ['kri']], 'Facility is not people; Perú alone is another country');
  assert.deepEqual(groups[0].criteria.titles, ['Gerente de Personas', 'Jefe de Reclutamiento y Selección', 'Gerentes de RRHH'], 'the search takes what Leo adds');
  assert.deepEqual(groups[0].criteria.industries, ['Retail', 'Minería', 'construcción']);
  assert.deepEqual(groups[0].criteria.locations, ['Chile'], 'the group searches where it started');
  assert.equal(of({ roles: 'Gerente de Facility', industries: '' }).source, 'perfil');
  assert.equal(of({ roles: '', industries: '' }).source, 'empresa');

  const capped = groupDropPeople([
    { id: 'ana', criteria: of(null) }, { id: 'mau', criteria: of({ roles: 'Gerente de Facility', industries: 'Retail' }) },
    { id: 'kri', criteria: of({ roles: 'Jefe de Selección', industries: 'Retail', locations: 'Perú' }) },
  ], 1);
  assert.deepEqual(capped.map(group => group.people), [['ana', 'mau'], ['kri']], 'past the limit they share the largest search of their country; Perú keeps its own (27 nov)');
  assert.deepEqual(capped[1].criteria.locations, ['Perú']);
});

test('whoever looks for companies of a size does not share the search of someone who looks for any', () => {
  const sized: DropCriteria = { ...criteria, sizes: ['100,500'] };
  const groups = groupDropPeople([{ id: 'ana', criteria }, { id: 'leo', criteria }, { id: 'mau', criteria: sized }, { id: 'sol', criteria: { ...sized, industries: ['retail', 'minería'] } }], 5);
  assert.deepEqual(groups.map(group => [group.people, group.criteria.sizes]), [[['ana', 'leo'], []], [['mau', 'sol'], ['100,500']]]);
});

test('in a shared search, each person gets the contacts closest to their own customer', () => {
  const ops: DropCriteria = { ...criteria, titles: ['Jefe de Operaciones'] };
  const pool = [candidate('1', 'A', { title: 'Gerente de Personas' }), candidate('2', 'B', { title: 'Jefe de Operaciones' })];
  const out = assignDrops(pool, ['ana', 'leo'], none(), { ...criteria, titles: ['Gerente de Personas', 'Jefe de Operaciones'] }, 1,
    person => (person === 'leo' ? ops : criteria));
  assert.deepEqual([out.get('ana')![0].company, out.get('leo')![0].company], ['A', 'B']);
});

test('each person gets different contacts, one per company, never someone the team has', () => {
  const pool = [
    candidate('1', 'Ripley'), candidate('2', 'Ripley'), candidate('3', 'Falabella', { hasPhone: true }), candidate('4', 'Paris'), candidate('5', 'Lider'),
    candidate('6', 'Tottus'), candidate('7', 'Unimarc'), candidate('8', 'Jumbo'), candidate('9', 'Hites'), candidate('10', 'Abcdin'),
    candidate('11', 'Corona', { hasEmail: false }), candidate('12', 'Sodimac', { emailKey: 'known@sodimac.cl' }), candidate('13', 'Easy'),
  ];
  const known = { ...none(), emails: new Set(['known@sodimac.cl']) };
  const out = assignDrops(pool, ['ana', 'leo'], known, criteria, 5);
  const ana = out.get('ana')!, leo = out.get('leo')!;
  assert.equal(ana.length, 5);
  assert.equal(leo.length, 5);
  assert.equal(ana[0].company, 'Falabella', 'the one with a phone goes first');
  const ids = [...ana, ...leo].map(item => item.leadId);
  assert.equal(new Set(ids).size, 10, 'nobody twice');
  assert.equal(new Set(ana.map(item => item.company)).size, 5, 'one per company for each person');
  assert.ok(!ids.includes(pool[10].leadId), 'without an email, no');
  assert.ok(!ids.includes(pool[11].leadId), 'the team has them already');
  const companies = [...ana, ...leo].map(item => item.company);
  assert.equal(new Set(companies).size, 10, 'while there are enough, a company for one person only');
});

test('with few contacts, everyone gets some; by default, one each', () => {
  const out = assignDrops([candidate('1', 'A'), candidate('2', 'B'), candidate('3', 'C')], ['ana', 'leo'], none(), criteria, 5);
  assert.deepEqual([out.get('ana')!.length, out.get('leo')!.length], [2, 1]);
  const daily = assignDrops([candidate('1', 'A'), candidate('2', 'A', { hasPhone: true }), candidate('3', 'B')], ['ana', 'leo'], none(), criteria);
  assert.deepEqual([...daily.values()].map(picks => picks.map(item => item.company)), [['A'], ['B']], 'one contact of the day each, at different companies');
});

test('a company from another country is not offered, even when the person works in the country asked (gou.mx, Santiago)', () => {
  // Rodrigo's contact of the day on 21 Oct: «Gerente de Personas» at a Mexican moving company, located in Santiago.
  const gou = candidate('1', 'Gou', { domain: 'gou.mx', hasPhone: true });
  const out = assignDrops([gou, candidate('2', 'Ripley')], ['ana'], none(), criteria);
  assert.deepEqual(out.get('ana')!.map(item => item.company), ['Ripley'], 'the Mexican company goes even with a phone');
  assert.deepEqual(assignDrops([gou], ['ana'], none(), criteria).get('ana'), [], 'and nothing is better than that contact');

  assert.equal(foreignDomain('gou.mx', ['Chile']), true);
  assert.equal(foreignDomain('www.empresa.com.ar', ['Chile']), true);
  assert.equal(foreignDomain('banco.com.co', ['Chile']), true);
  assert.equal(foreignDomain('ripley.cl', ['Chile']), false);
  assert.equal(foreignDomain('gou.mx', ['Chile', 'México']), false, 'a team that searches Mexico too');
  assert.equal(foreignDomain('gou.mx', ['Chile', 'Perú']), true, 'accents and other places do not matter');
  // A `.com` or a startup `.co` says no country; places that name none leave the search as it is.
  assert.equal(foreignDomain('ripley.com', ['Chile']), false);
  assert.equal(foreignDomain('startup.co', ['Chile']), false);
  assert.equal(foreignDomain('gou.mx', ['Santiago']), false);
  assert.equal(foreignDomain(null, ['Chile']), false);
});

test('why a contact fits, and the facts of its company', () => {
  // What matched, not the role again: it is on the screen right beside it.
  assert.equal(whyText({ title: 'Gerente de Personas', industry: 'Retail', city: 'Santiago' }, criteria), 'Calza con tu cliente ideal por su cargo y su rubro (retail), en Santiago.');
  assert.equal(whyText({ title: 'Gerente de Personas', industry: null, city: null }, { ...criteria, source: 'equipo' }), 'Calza con el cliente ideal de tu equipo por su cargo.');
  assert.equal(whyText({ title: null, industry: null, city: null }, { ...criteria, source: 'contactos' }), 'Calza con los contactos que guarda tu equipo.');
  assert.deepEqual(researchFacts({ company: 'Ripley', industry: 'Retail', size: 12000, city: 'Santiago', about: 'Vende ropa y hogar.' }), ['Vende ropa y hogar.', 'Retail · 12.000 personas · Santiago']);
});

test('a title as people write it: the linking words in lower case, one in capitals as it is', () => {
  assert.equal(tidyTitle('Jefe De Reclutamiento Y Selección'), 'Jefe de Reclutamiento y Selección');
  assert.equal(tidyTitle('Gerente  General De Operaciones E Innovación'), 'Gerente General de Operaciones e Innovación');
  assert.equal(tidyTitle('De la Fuente Consultores'), 'De la Fuente Consultores', 'the first word stays');
  assert.equal(tidyTitle('JEFE DE VENTAS'), 'JEFE DE VENTAS');
  assert.equal(tidyTitle('Head Of People'), 'Head Of People');
  assert.equal(tidyTitle('Subgerente de RR.HH.'), 'Subgerente de RR.HH.');
  assert.equal(tidyTitle(''), null);
  assert.equal(tidyTitle(null), null);
});

test('a company with its legal form as Chile writes it', () => {
  assert.equal(tidyCompany('Logistica S.a.'), 'Logistica S.A.');
  assert.equal(tidyCompany('Transportes Rutas Spa'), 'Transportes Rutas SpA');
  assert.equal(tidyCompany('Servicios Norte Ltda'), 'Servicios Norte Ltda.');
  assert.equal(tidyCompany('Aseo Sur Eirl'), 'Aseo Sur EIRL');
  assert.equal(tidyCompany('Casa Spa Termal'), 'Casa Spa Termal', 'only at the end');
  assert.equal(tidyCompany('Mesa'), 'Mesa');
  assert.equal(tidyCompany(' '), null);
});

test('the email table escapes what came from outside and links to the drop', () => {
  const item = { leadId: 'lf_1', name: 'Ana <b>', title: 'Gerente', company: 'R&R', domain: null, industry: null, size: null, city: null, hasEmail: true, hasPhone: false, why: 'Calza.', research: [], draft: null };
  const section = dropEmailSection([item], 'drop-1', 'https://app.antonia.ai/');
  assert.equal(section.link, `https://app.antonia.ai${dropHref('drop-1')}`);
  assert.match(section.html, /Ana &lt;b&gt;/);
  assert.match(section.html, /R&amp;R/);
  assert.doesNotMatch(section.html, /Ana <b>/);
  assert.match(section.text, /^Tu contacto de hoy, con su correo listo:/);
  assert.match(section.html, />Ver y guardar</);
  // One contact is a block, not a three-column table that breaks on a phone: name, role · company, why.
  assert.doesNotMatch(section.html, /<th |<table(?! role="presentation")/);
  assert.match(section.html, /font-weight:600[^>]*>Ana &lt;b&gt;<\/p><p[^>]*>Gerente · R&amp;R<\/p><p[^>]*>Calza\.<\/p>/);
  assert.match(section.html, />Contacto del día<\/p><p[^>]*>Tu contacto de hoy, con su correo listo\.<\/p>/);
  // When the drop is all the email has, the title and its lead are left out.
  const bare = dropEmailSection([item], 'drop-1', 'https://app.antonia.ai/', { heading: false });
  assert.doesNotMatch(bare.html, /Contacto del día|Tu contacto de hoy, con su correo listo/);
  assert.doesNotMatch(bare.text, /^Tu contacto de hoy/);
  assert.match(bare.html, />Ver y guardar</);
  // Several: a card each with its own way in (below), and one link to all of them. Their email came with the search, so each is to save.
  const two = dropEmailSection([item, { ...item, leadId: 'lf_2' }], 'drop-1', 'https://app.antonia.ai/');
  assert.match(two.html, /href="https:\/\/app\.antonia\.ai\/dashboard\/contactos\/drop-1\?c=lf_2"[^>]*>Ver y guardar<\/a>/);
  assert.match(two.html, />Ver los 2 juntos</);
  assert.match(two.text, /^2 contactos nuevos para ti:/);
  assert.match(two.text, /Guardarlos no gasta créditos\.$/);
  assert.equal(dropSubject([item]), 'Tu contacto de hoy: Gerente en R&R');
  assert.equal(dropSubject([{ title: null, company: null }]), 'Tu contacto de hoy');
  assert.equal(dropSubject([item, item]), '2 contactos nuevos para ti');
  assert.equal(dropSubject([item, item], { team: 'Andes Cursos' }), '2 contactos nuevos de Andes Cursos para ti', 'whoever gets them for two workspaces reads which');
  // The first reason it is worth it for what the person sells goes under the why; the rest are in the PDF.
  const advised = dropEmailSection([{ ...item, reasons: ['Revisa a cada persona que entra.', 'Otra.'] }], 'drop-1', 'https://app.antonia.ai/');
  assert.match(advised.html, /Calza\.<\/p><p[^>]*>Revisa a cada persona que entra\.<\/p><\/div><div[^>]*><table/);
  assert.doesNotMatch(advised.html, /Otra\./);
  assert.match(advised.text, /Calza\. Revisa a cada persona que entra\./);
});

test('how a contact fits, criterion by criterion: by the words of the title and the industry, the place and the size', () => {
  const ana = { title: 'Head of People', industry: 'Retail', size: 300, city: 'Las Condes', state: 'Santiago Metropolitan Region', country: 'Chile' };
  const wanted: DropCriteria = { titles: ['Gerente de Personas', 'Jefe de RR. HH.'], industries: ['retail', 'minería'], locations: ['Santiago'], sizes: ['51,200', '201,500'], source: 'perfil' };
  assert.deepEqual(dropFit(ana, wanted), [
    { criterion: 'Cargo', theirs: 'Head of People', wanted: 'Gerente de Personas, Jefe de RR. HH.', match: 'yes' },
    { criterion: 'Rubro', theirs: 'Retail', wanted: 'retail, minería', match: 'yes' },
    { criterion: 'Lugar', theirs: 'Las Condes, Región Metropolitana, Chile', wanted: 'Santiago', match: 'partial' },
    { criterion: 'Tamaño', theirs: '300 personas', wanted: '51 a 200 personas o 201 a 500 personas', match: 'yes' },
  ], '«People» is «Personas»; Las Condes is a part of Santiago the search kept to');
  const other = dropFit({ title: 'Gerente de Ventas', industry: 'Reclutamiento y personal', size: null, city: 'Lima', state: null, country: 'Peru' },
    { titles: ['Gerente General', 'Jefe de Operaciones Comerciales'], industries: ['servicios transitorios'], locations: ['Chile'], sizes: ['5001,1000000'], source: 'empresa' },
    value => value === 'servicios transitorios');
  assert.deepEqual(other.map(entry => [entry.criterion, entry.match]), [['Cargo', 'partial'], ['Rubro', 'yes'], ['Lugar', 'no'], ['Tamaño', 'unknown']],
    '«Gerente General» is compared with its level; the industry as the search names it; Perú is not Chile; no size, no guess');
  assert.equal(other[3].wanted, 'Más de 5.000 personas');
  assert.deepEqual(dropFit({ title: null, industry: null, size: 10, city: null, state: null, country: null }, criteria).map(entry => [entry.criterion, entry.theirs, entry.match]),
    [['Cargo', 'Sin dato', 'unknown'], ['Rubro', 'Sin dato', 'unknown'], ['Lugar', 'Sin dato', 'unknown']], 'no size asked, no size row');
  assert.equal(placeLabel({ city: 'Santiago', state: 'Santiago', country: 'Chile' }), 'Santiago, Chile');
  assert.equal(placeLabel({ city: null, state: 'Valparaíso Region', country: null }), 'Región de Valparaíso');
  assert.deepEqual([seniorityLabel('manager'), seniorityLabel('c_suite'), departmentLabel('human_resources'), departmentLabel('field_sales'), seniorityLabel(null)],
    ['Gerencia o jefatura', 'Alta dirección', 'Recursos humanos', 'Field sales', null]);
});

test('a team\'s plan: how many contacts and on which days, and anything out of range falls back to one on Tuesdays, Wednesdays and Fridays', () => {
  assert.deepEqual(dropPlanOf({ lead_drop_size: 6, lead_drop_weekdays: [5, 1, 2, 3, 4, 4] }), { size: 6, weekdays: [1, 2, 3, 4, 5] });
  assert.deepEqual(dropPlanOf(null), DEFAULT_DROP_PLAN);
  assert.deepEqual(dropPlanOf({ lead_drop_size: 0, lead_drop_weekdays: [] }), DEFAULT_DROP_PLAN);
  assert.deepEqual(dropPlanOf({ lead_drop_size: 99, lead_drop_weekdays: [0, 6, 7] }), DEFAULT_DROP_PLAN, 'no weekends, no more than ten');
  assert.deepEqual(dropPlanOf({ lead_drop_size: '3', lead_drop_weekdays: ['2', '4'] }), { size: 3, weekdays: [2, 4] }, 'as the database may send them');
  const daily = dropPlanOf({ lead_drop_size: 6, lead_drop_weekdays: [1, 2, 3, 4, 5] });
  // 19 Oct 2026 is a Monday; the 24th, a Saturday.
  assert.deepEqual(['19', '20', '22', '24', '25'].map(day => dropDay(new Date(`2026-10-${day}T15:00:00.000Z`), daily)), [true, true, true, false, false]);
  assert.deepEqual(['19', '22', '23', '24'].map(day => nextDropDay(new Date(`2026-10-${day}T15:00:00.000Z`), daily)), ['mañana', 'mañana', 'el lunes', 'el lunes']);
});

test('a person\'s own plan: how many contacts they get whatever the team\'s, on the team\'s days unless they have their own (15 nov)', () => {
  const team = { size: 1, weekdays: [2, 3, 5] };
  assert.deepEqual(personDropPlanOf({ lead_drop_size: 6, lead_drop_weekdays: null, starts_on: '2026-11-16' }), { size: 6, weekdays: null, startsOn: '2026-11-16' });
  assert.equal(personDropPlanOf({ lead_drop_size: 20 })?.size, 20, 'twice the most a team\'s plan may ask for');
  assert.deepEqual(personDropPlanOf({ lead_drop_size: 3, lead_drop_weekdays: [5, 1, 1], starts_on: '2026-11-16T03:00:00Z' }), { size: 3, weekdays: [1, 5], startsOn: '2026-11-16' });
  assert.deepEqual(personDropPlanOf({ lead_drop_size: 2, lead_drop_weekdays: [6, 7], starts_on: 'ayer' }), { size: 2, weekdays: null, startsOn: null }, 'days out of the working week are the team\'s');
  for (const row of [null, undefined, {}, { lead_drop_size: 0 }, { lead_drop_size: 21 }, { lead_drop_size: 'seis' }]) assert.equal(personDropPlanOf(row as any), null);
  assert.deepEqual(planOfPerson(team, { size: 6, weekdays: null, startsOn: null }), { size: 6, weekdays: [2, 3, 5] });
  assert.deepEqual(planOfPerson(team, { size: 6, weekdays: [1, 2, 3, 4, 5], startsOn: null }), { size: 6, weekdays: [1, 2, 3, 4, 5] });
  assert.equal(planOfPerson(team, null), team);
  assert.equal(planOfPerson(team), team);
  // Where someone of the team has a plan of their own, whoever has none gets nothing; whoever has one keeps it.
  assert.deepEqual(planOfPerson(team, null, true), { size: 0, weekdays: [] });
  assert.deepEqual(planOfPerson(team, { size: 6, weekdays: null, startsOn: null }, true), { size: 6, weekdays: [2, 3, 5] });
  assert.equal(dropDay(new Date('2026-11-20T15:00:00.000Z'), planOfPerson(team, null, true)), false);
  // People of one team who get a different number of contacts are searched apart, the most first.
  const sizes: Record<string, number> = { ana: 1, leo: 6, sol: 1, tom: 6, eva: 3 };
  assert.deepEqual(groupByDropSize(['ana', 'leo', 'sol', 'tom', 'eva'], userId => sizes[userId]), [{ size: 6, people: ['leo', 'tom'] }, { size: 3, people: ['eva'] }, { size: 1, people: ['ana', 'sol'] }]);
  assert.deepEqual(groupByDropSize([], () => 1), []);
});

test('a company is one whatever its legal form or its country, and what the team got today is not offered to someone else', () => {
  assert.deepEqual(['Walmart Chile', 'WALMART', 'Walmart Chile S.A.', 'Wálmart®', 'Walmart SpA'].map(companyKey), ['walmart', 'walmart', 'walmart', 'walmart', 'walmart']);
  assert.deepEqual(['Banco de Chile', 'Clínica Las Condes Ltda.', 'Sodimac Perú', '', null].map(companyKey), ['banco de chile', 'clinica las condes', 'sodimac', '', '']);
  assert.deepEqual(companyKeys({ leadId: 'L1', domain: 'Walmart.cl', company: 'Walmart Chile' }), ['walmart.cl', 'walmart']);
  assert.deepEqual(companyKeys({ leadId: 'L1', domain: null, company: null }), ['l1'], 'nothing to tell the company by: the person alone');

  // Apollo's free search names no site: «Walmart» and «Walmart Chile» are told apart by name.
  const bare = (id: string, company: string) => candidate(id, company, { domain: null });
  const scores = new Map<string, DropScore>();
  const pool = [bare('1', 'Walmart'), bare('2', 'Walmart Chile'), bare('3', 'Ripley'), bare('4', 'Falabella S.A.'), bare('5', 'Paris')];
  pool.forEach((item, index) => scores.set(item.leadId, { titleClass: 'exact', score: 90 - index }));
  const deps = { criteriaOf: () => criteria, scoreOf: (_person: string, item: DropCandidate) => scores.get(item.leadId) ?? null };
  const shared = pickRankedDrops(pool, ['ana', 'leo'], none(), 2, deps);
  assert.deepEqual([...shared.values()].flat().map(item => item.company).sort(), ['Falabella S.A.', 'Paris', 'Ripley', 'Walmart'], 'one person of the retailer, not two');
  // What another group of the team got earlier today counts too.
  const later = pickRankedDrops(pool, ['eva'], { ...none(), companies: new Set(['walmart', 'falabella']) }, 2, deps);
  assert.deepEqual(later.get('eva')!.map(item => item.company), ['Ripley', 'Paris']);
  const byTitle = assignDrops(pool, ['eva'], { ...none(), companies: new Set(['walmart', 'ripley']) }, criteria, 2);
  assert.deepEqual(byTitle.get('eva')!.map(item => item.company), ['Falabella S.A.', 'Paris']);
  // With nobody else left, the company is offered again rather than leaving the person without contacts.
  const few = pickRankedDrops(pool.slice(0, 2), ['eva'], { ...none(), companies: new Set(['walmart']) }, 1, deps);
  assert.deepEqual(few.get('eva')!.map(item => item.company), ['Walmart']);
});

test('the finder\'s pick: the customer\'s own roles by score, and the last slots for roles next to them', () => {
  assert.deepEqual([1, 2, 3, 6, 10].map(exploreSlots), [0, 0, 1, 2, 3]);
  const scores = new Map<string, DropScore>();
  const scored = (id: string, company: string, titleClass: DropScore['titleClass'], score: number, extra: Partial<DropCandidate> = {}) => {
    const item = candidate(id, company, extra);
    scores.set(item.leadId, { titleClass, score });
    return item;
  };
  const pool = [
    scored('1', 'Ripley', 'exact', 60), scored('2', 'Falabella', 'exact', 90), scored('3', 'Paris', 'similar', 80), scored('4', 'Lider', 'exact', 70),
    scored('5', 'Tottus', 'similar', 50), scored('6', 'Jumbo', 'exact', 40), scored('7', 'Hites', 'related', 85), scored('8', 'Easy', 'related', 30),
    scored('9', 'Sodimac', 'related', 55), scored('10', 'Falabella', 'exact', 88), scored('11', 'Corona', 'exact', 99, { hasEmail: false }),
    candidate('12', 'Unimarc'), // nothing to do with the customer's roles: the finder gave it no score
  ];
  const deps = { criteriaOf: () => criteria, scoreOf: (_person: string, item: DropCandidate) => scores.get(item.leadId) ?? null };
  const [mine] = [...pickRankedDrops(pool, ['ana'], none(), 6, deps).values()];
  assert.deepEqual(mine.map(item => [item.company, item.track ?? 'core']),
    [['Falabella', 'core'], ['Paris', 'core'], ['Lider', 'core'], ['Ripley', 'core'], ['Hites', 'explore'], ['Sodimac', 'explore']],
    'four of the customer\'s roles by score, one per company, then the two best of the roles next to them');
  assert.ok(!mine.some(item => item.company === 'Corona' || item.company === 'Unimarc'), 'nobody without an email, nobody without a score');

  // Two people share the pool in turns: nobody twice, and a company only once while there are others.
  const shared = pickRankedDrops(pool, ['ana', 'leo'], none(), 3, deps);
  const all = [...shared.values()].flat();
  assert.equal(new Set(all.map(item => item.leadId)).size, 6);
  assert.equal(new Set(all.map(item => item.company)).size, 6);
  assert.deepEqual([...shared.values()].map(items => items.filter(item => item.track === 'explore').length), [1, 1], 'each one\'s last slot explores');

  // Without roles next to the customer's, the exploring slots are filled with its own; without its own, with what there is.
  const onlyCore = pickRankedDrops(pool.filter(item => scores.get(item.leadId)?.titleClass !== 'related'), ['ana'], none(), 6, deps);
  assert.deepEqual(onlyCore.get('ana')!.map(item => [item.company, item.track]),
    [['Falabella', undefined], ['Paris', undefined], ['Lider', undefined], ['Ripley', undefined], ['Tottus', undefined], ['Jumbo', undefined]]);
  const onlyRelated = pickRankedDrops(pool.filter(item => scores.get(item.leadId)?.titleClass === 'related'), ['ana'], none(), 2, deps);
  assert.deepEqual(onlyRelated.get('ana')!.map(item => [item.company, item.track]), [['Hites', 'explore'], ['Sodimac', 'explore']]);
});

test('the mix: whoever decides first, and the last slots for someone of the area who can refer the person to them', () => {
  // 16 Nov 2026, the owner: «a lo mejor deberíamos hacerlo mixto: leads que son directamente el que necesitan y también leads que
  // podrían referirlos con la persona indicada».
  const scores = new Map<string, DropScore>();
  const scored = (id: string, company: string, score: DropScore) => { const item = candidate(id, company); scores.set(item.leadId, score); return item; };
  const pool = [
    scored('1', 'Ripley', { titleClass: 'exact', score: 95 }), scored('2', 'Falabella', { titleClass: 'exact', score: 90 }), scored('3', 'Paris', { titleClass: 'similar', score: 85 }),
    scored('4', 'Lider', { titleClass: 'exact', score: 80 }), scored('5', 'Tottus', { titleClass: 'exact', score: 75 }),
    scored('6', 'Jumbo', { titleClass: 'similar', score: 99, role: 'refer' }), scored('7', 'Hites', { titleClass: 'related', score: 70, role: 'refer' }),
    scored('8', 'Easy', { titleClass: 'similar', score: 60, role: 'refer' }), scored('9', 'Sodimac', { titleClass: 'related', score: 65 }),
  ];
  const deps = { criteriaOf: () => criteria, scoreOf: (_person: string, item: DropCandidate) => scores.get(item.leadId) ?? null };
  const [six] = [...pickRankedDrops(pool, ['ana'], none(), 6, deps).values()];
  assert.deepEqual(six.map(item => [item.company, item.role ?? item.track ?? 'decide']),
    [['Ripley', 'decide'], ['Falabella', 'decide'], ['Paris', 'decide'], ['Lider', 'decide'], ['Jumbo', 'refer'], ['Hites', 'refer']],
    'four who decide, by score, and two who can refer: a referrer never takes the place of someone who decides, whatever its score');
  // Without anyone to refer, those slots go to the roles next to the customer's, as before; with only referrers, they fill the drop.
  const none2 = pickRankedDrops(pool.filter(item => scores.get(item.leadId)?.role !== 'refer'), ['ana'], none(), 6, deps).get('ana')!;
  assert.deepEqual(none2.map(item => [item.company, item.role ?? item.track ?? 'decide']).slice(4), [['Sodimac', 'explore'], ['Tottus', 'decide']]);
  const only = pickRankedDrops(pool.filter(item => scores.get(item.leadId)?.role === 'refer'), ['ana'], none(), 2, deps).get('ana')!;
  assert.deepEqual(only.map(item => [item.company, item.role]), [['Jumbo', 'refer'], ['Hites', 'refer']]);
  // Said as what they are for, in the app and in the emails.
  assert.equal(whyText({ title: 'Ingeniero de Prevención', industry: 'Minería', city: 'Calama', role: 'refer' }, { ...criteria, source: 'perfil' }),
    'Trabaja en el área que buscas, en tu rubro objetivo (minería), en Calama: no decide la compra, pero puede decirte quién la ve o presentarte.');
});

test('a role next to the customer\'s says so, instead of «calza por su cargo»', () => {
  assert.equal(whyText({ title: 'Jefe de Operaciones', industry: 'Retail', city: 'Santiago', track: 'explore' }, criteria),
    'Su cargo es vecino a los que buscas, en tu rubro objetivo (retail), en Santiago: te lo proponemos para probar si también te sirve.');
  assert.equal(whyText({ title: 'Jefe de Operaciones', industry: null, city: null, track: 'explore' }, criteria),
    'Su cargo es vecino a los que buscas: te lo proponemos para probar si también te sirve.');
});

test('a contact\'s emails as a campaign sends them: the first at once, each follow-up so many days after the one before', () => {
  const draft = { subject: 'Brigadas', body: 'Hola' };
  const followUps = [{ day: 3, subject: 'Uno', body: 'A' }, { day: 7, subject: 'Dos', body: 'B' }, { day: 11, subject: 'Tres', body: 'C' }];
  assert.deepEqual(dropCampaignMessages({ draft, followUps }).map(message => message.delayDays), [0, 2, 4, 4]);
  assert.deepEqual(dropCampaignMessages({ draft, followUps: [{ day: 1, subject: 'Uno', body: 'A' }, { day: 1, subject: 'Dos', body: 'B' }] }).map(message => message.delayDays), [0, 1, 1],
    'never two the same day, whatever the Writer said');
  assert.deepEqual(dropCampaignMessages({ draft: null, followUps }), []);
  // With the day it starts, no follow-up falls on a weekend: from a Friday, the one of two days later waits for Monday, and the
  // next ones keep their distance from it; from a Monday, the one that would fall on Sunday.
  assert.deepEqual(dropCampaignMessages({ draft, followUps }, new Date('2026-11-13T15:00:00.000Z')).map(message => message.delayDays), [0, 3, 4, 4]);
  assert.deepEqual(dropCampaignMessages({ draft, followUps }, new Date('2026-11-16T15:00:00.000Z')).map(message => message.delayDays), [0, 2, 5, 4]);
  assert.deepEqual(dropSchedule({ draft, followUps }, new Date('2026-11-16T15:00:00.000Z')), ['2026-11-16', '2026-11-18', '2026-11-23', '2026-11-27']);
  // Thursday 12 Nov 2026, late in Chile: the day is Chile's, and Saturday's follow-up goes on Monday.
  assert.deepEqual(dropSchedule({ draft, followUps }, new Date('2026-11-13T02:30:00.000Z')), ['2026-11-13', '2026-11-16', '2026-11-20', '2026-11-24'],
    'approved at 23:30 in Chile, the first one goes out the next morning');
  assert.deepEqual(dropSchedule({ draft, followUps }, new Date('2026-12-23T15:00:00.000Z')).slice(0, 2), ['2026-12-23', '2026-12-28'], 'a follow-up that falls on Christmas waits for the next working day');
  assert.deepEqual(['2026-11-12', '2026-11-14', '2026-12-01'].map(shortDay), ['jue 12 nov', 'sáb 14 nov', 'mar 1 dic']);
});

test('the email of several contacts: a card each with who it is, what is happening, why and its campaign in a line, and its own way in', () => {
  const base = (id: string, name: string, company: string, extra: Record<string, unknown> = {}) => ({ ...candidate(id, company), name, title: 'Gerente HSE', why: 'Calza con tu cliente ideal por su cargo.',
    research: [], provider: 'apollo' as const, draft: { subject: 'Brigadas en <faena>', body: `Hola {{nombre}},\n\n${'¿Cómo cubren los turnos de noche? '.repeat(12)}` },
    followUps: [{ day: 3, subject: 'Uno', body: 'A' }, { day: 7, subject: 'Dos', body: 'B' }], ...extra });
  const items = [
    base('1', 'Pedro Ar***a', 'Minera Andina', { reasons: ['Una razón de antes.'], approach: 'Un abordaje de antes.',
      brief: { company: 'Produce cobre.', fit: 'Una planta nueva suma áreas que proteger.', role: 'Responde por la seguridad.', opener: 'Pregúntale por la planta nueva.',
        news: { text: 'Anunció una planta concentradora nueva.', date: '3 nov 2026', source: 'Diario Financiero', url: 'https://diario.example/planta' } } }),
    base('2', 'Luisa Soto', 'Puerto Sur', { track: 'explore' as const, savedLeadId: 'e-2', reasons: ['Su cargo decide la contratación de brigadas.'] }),
    base('3', 'Ana Rojas', 'Forestal Sur', { savedLeadId: 'e-3', campaign: { id: 'c-1', provider: 'google' as const, approvedAt: '2026-11-12T12:00:00Z' }, draft: null, followUps: [] }),
  ];
  const section = dropEmailSection(items as any, 'drop-1', 'https://app.test/', { now: new Date('2026-11-12T12:00:00.000Z') });
  assert.equal(section.link, 'https://app.test/dashboard/contactos/drop-1');
  assert.equal(dropContactHref(section.link, items[0] as any), 'https://app.test/dashboard/contactos/drop-1?c=lf_000000000000000000000001&enriquecer=1');
  // The text version, as a phone's preview reads it.
  assert.match(section.text, /^3 contactos nuevos para ti, cada uno con su campaña lista:\n\nPedro A\., Gerente HSE en Minera Andina\nPor qué: Una planta nueva suma áreas que proteger\.\nAhora: Anunció una planta concentradora nueva \(Diario Financiero, 3 nov 2026\)\.\nCómo abrir: Pregúntale por la planta nueva\.\nPrimer correo: «Brigadas en <faena>»\. Hola Pedro, ¿Cómo cubren/,
    'the preview reads as the contact would get it: their first name, not «{{nombre}}»');
  assert.match(section.text, /2 seguimientos si no responde: lun 16 nov y vie 20 nov\.\nEnriquecer y revisar · 1 crédito: https:\/\/app\.test\/dashboard\/contactos\/drop-1\?c=lf_000000000000000000000001&enriquecer=1/);
  assert.match(section.text, /Luisa Soto, Gerente HSE en Puerto Sur \(para explorar\)\nPor qué: Su cargo decide la contratación de brigadas\.\nPrimer correo:[\s\S]*Revisar y aprobar: https:\/\/app\.test\/dashboard\/contactos\/drop-1\?c=lf_000000000000000000000002\n/,
    'with its email already: no lookup asked, and the step is to approve');
  assert.match(section.text, /Ana Rojas, Gerente HSE en Forestal Sur\nPor qué: Calza con tu cliente ideal por su cargo\.\nVer su campaña: /);
  assert.match(section.text, /Verlos todos: https:\/\/app\.test\/dashboard\/contactos\/drop-1\nEnriquecer busca su correo y usa 1 crédito por contacto\. Al aprobar, los correos salen desde tu Gmail u Outlook y se detienen si responde\. Los correos completos van en el PDF adjunto\.$/);
  // The preview is cut at a word, and what came from outside is escaped.
  const preview = section.text.match(/Primer correo: «[^»]*»\. ([^\n]*)/)![1];
  assert.ok(preview.length <= 151 && preview.endsWith('…'));
  assert.match(section.html, /Brigadas en &lt;faena&gt;/);
  assert.doesNotMatch(section.html, /<faena>/);
  assert.equal((section.html.match(/>Campaña lista<\/span> &nbsp;«Brigadas en &lt;faena&gt;» · primer correo y 2 seguimientos<\/p>/g) || []).length, 2, 'the one without emails has no campaign line');
  // The card is scanned, not read (16 Nov 2026): the initials of each on a tint, the news apart with its source, one line of why.
  // How to open and the email itself stay in the text version, on the page and in the PDF.
  assert.deepEqual([...section.html.matchAll(/line-height:40px;text-align:center">([^<]+)<\/td>/g)].map(match => match[1]), ['PA', 'LS', 'AR']);
  assert.match(section.html, />Ahora<\/p><p[^>]*>Anunció una planta concentradora nueva\.<\/p><p[^>]*>Diario Financiero · 3 nov 2026<\/p>/);
  assert.match(section.html, />Una planta nueva suma áreas que proteger\.<\/p>/);
  assert.doesNotMatch(section.html, /Cómo abrir|Pregúntale por la planta nueva|¿Cómo cubren los turnos de noche/);
  assert.match(section.html, /href="https:\/\/app\.test\/dashboard\/contactos\/drop-1\?c=lf_000000000000000000000001&amp;enriquecer=1"[^>]*>Enriquecer y revisar · 1 crédito<\/a>/);
  // What a contact is goes next to its name as a pill, and each card is a table: its air and its edge hold in Outlook.
  assert.match(section.html, />Luisa Soto <span style="[^"]*border-radius:999px[^"]*">Para explorar<\/span><\/p>/);
  assert.equal((section.html.match(/bgcolor="#ffffff" style="[^"]*border:1px solid #e5e7eb;border-radius:16px"/g) || []).length, 3);
  assert.doesNotMatch(section.html, /<div style="[^"]*padding:1[0-9]px/, 'no card or block drawn with a padded div');
  assert.match(section.html, /<td bgcolor="#ffffff"[^>]*><a href="https:\/\/app\.test\/dashboard\/contactos\/drop-1"[^>]*>Ver los 3 juntos<\/a>/);
  assert.equal(section.summary, '3 contactos nuevos, cada uno con su campaña lista para aprobar.');
  // Inside another alert the heading is the alert's.
  assert.match(section.html, />Contacto del día<\/p><p[^>]*>3 contactos nuevos para ti, cada uno con su campaña lista<\/p>/);
  assert.doesNotMatch(dropEmailSection(items as any, 'drop-1', 'https://app.test', { heading: false }).html, /Contacto del día|3 contactos nuevos para ti/);
  // Used from the inbox (server/lead-drop-link.ts): every button opens the drop's own page, and arriving there looks nothing up.
  const open = dropEmailSection(items as any, 'drop-1', 'https://app.test/', { now: new Date('2026-11-12T12:00:00.000Z'), link: 'https://app.test/contactos/TOKEN' });
  assert.equal(open.link, 'https://app.test/contactos/TOKEN');
  assert.match(open.html, /href="https:\/\/app\.test\/contactos\/TOKEN\?c=lf_000000000000000000000001"[^>]*>Enriquecer y revisar · 1 crédito<\/a>/);
  assert.match(open.text, /Verlos todos: https:\/\/app\.test\/contactos\/TOKEN\n/);
  assert.ok(!open.html.includes('enriquecer=1') && !open.text.includes('enriquecer=1') && !open.html.includes('/dashboard/contactos/') && !open.text.includes('/dashboard/contactos/'));
  assert.equal(dropContactHref('https://app.test/contactos/TOKEN', items[0] as any, true), 'https://app.test/contactos/TOKEN?c=lf_000000000000000000000001');
});

test('from the inbox the person chooses how to go on: all of them looked up at once, with their mobiles or without, or the same contacts in the app', () => {
  const contact = (leadId: string, extra: Record<string, unknown> = {}) => ({ leadId, name: 'Ana Soto', title: 'Gerente', company: 'Andina', domain: null, industry: null, size: null, city: null, hasEmail: true, hasPhone: false,
    why: 'Calza.', research: [], provider: 'apollo', draft: { subject: 'Hola', body: 'Hola {{nombre}}' }, ...extra });
  const token = 'A'.repeat(48);
  const link = `https://app.test/contactos/${token}`;
  // «Abrir en ANTON.IA» is the email's own address, which sends straight to the contacts' screen: no stop in «Hoy» on the way.
  assert.equal(dropAppHref(link), link);
  assert.equal(dropAppHref(`${link}?c=x`), link);
  assert.equal(dropBulkHref(link, true), `${link}?todos=telefono`);
  const three = [contact('lf_000000000000000000000001'), contact('lf_000000000000000000000002'), contact('lf_000000000000000000000003')];
  const all = dropEmailSection(three as any, 'drop-1', 'https://app.test', { heading: false, link });
  // One main button, to look all of them up; the rest are outlined: with their mobiles, the app, and each contact's own.
  assert.equal((all.html.match(/<td bgcolor="#2563eb"/g) || []).length, 1);
  assert.match(all.html, new RegExp(`<td bgcolor="#2563eb"[^>]*><a href="${link.replace(/\./g, '\\.')}\\?todos=correo"[^>]*>Enriquecer los 3 · 3 créditos</a>`));
  assert.match(all.html, new RegExp(`<td bgcolor="#ffffff"[^>]*><a href="${link.replace(/\./g, '\\.')}\\?todos=telefono"[^>]*>Con sus teléfonos · 24 créditos</a>`));
  assert.match(all.html, new RegExp(`¿Prefieres la app\\? <a href="https://app\\.test/contactos/${token}"[^>]*>Abrir en ANTON\\.IA &rsaquo;</a>`), 'the app is a quiet link under the two ways to look them up');
  assert.match(all.html, /^<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eff6ff"/, 'the choice for all of them is the blue card, first');
  assert.equal((all.html.match(/<td bgcolor="#ffffff"[^>]*><a href="[^"]+\?c=lf_[0-9]+"[^>]*>Enriquecer y revisar · 1 crédito<\/a>/g) || []).length, 3);
  assert.match(all.text, /Enriquécelos de una vez\. Te respondemos en esta misma conversación con el correo de cada uno y su campaña lista para aprobar\. Con teléfonos, también el guion de cada llamada\./);
  assert.match(all.html, /font-weight:700;color:#111827">Enriquécelos de una vez<\/p>/);
  assert.match(all.text, /con su teléfono, 8 por ambos\. Nada se cobra al abrir: confirmas en la página\./);
  // Some already looked up: the button counts the ones that are left. With one left, its own button is the main one.
  const some = dropEmailSection([{ ...three[0], savedLeadId: 'e-1' }, three[1], three[2]] as any, 'drop-1', 'https://app.test', { link });
  assert.match(some.html, />Enriquecer los 2 que faltan · 2 créditos</);
  assert.match(some.html, />Con sus teléfonos · 16 créditos</);
  const last = dropEmailSection([{ ...three[0], savedLeadId: 'e-1' }, { ...three[1], savedLeadId: 'e-2' }, three[2]] as any, 'drop-1', 'https://app.test', { link });
  assert.doesNotMatch(last.html, /todos=/);
  assert.match(last.html, /<td bgcolor="#2563eb"[^>]*><a href="[^"]+\?c=lf_000000000000000000000003"[^>]*>Enriquecer y revisar · 1 crédito<\/a>/);
  assert.match(last.html, /<td bgcolor="#ffffff"[^>]*><a href="[^"]+"[^>]*>Abrir en ANTON\.IA<\/a>/, 'with nothing to look up at once, the app is the outlined button');
  assert.match(last.text, /Sigue como prefieras\. Desde este correo, con el botón de cada contacto, o desde la app\./);
  // Without a page that needs no session, the email is as before: every button opens the app.
  const inApp = dropEmailSection(three as any, 'drop-1', 'https://app.test');
  assert.doesNotMatch(inApp.html, /todos=|Abrir en ANTON\.IA|Enriquécelos de una vez|Sigue como prefieras/);
  assert.equal((inApp.html.match(/<td bgcolor="#2563eb"/g) || []).length, 3);
});

test('a line for whoever sells says what is known, never what the search did not find', () => {
  // As a real run wrote them on 12 Nov 2026: the model talking about its own sources.
  assert.equal(withoutSourceTalk('Minera Andina procesa cobre; no hay evidencia disponible sobre dónde opera.'), 'Minera Andina procesa cobre.');
  assert.equal(withoutSourceTalk('Podría apoyar la continuidad de sus operaciones de procesamiento con prevención y respuesta ante emergencias, aunque la evidencia no detalla sus riesgos ni faenas.'),
    'Podría apoyar la continuidad de sus operaciones de procesamiento con prevención y respuesta ante emergencias.');
  assert.equal(withoutSourceTalk('Desde Sustentabilidad puede influir en la gestión ambiental y de concesiones, aunque su alcance sobre emergencias operacionales no está especificado.'),
    'Desde Sustentabilidad puede influir en la gestión ambiental y de concesiones.');
  // Nothing worth reading before it: the whole line goes.
  assert.equal(withoutSourceTalk('No hay información sobre la empresa.'), null);
  assert.equal(withoutSourceTalk('Opera; se desconoce dónde.'), null);
  assert.equal(withoutSourceTalk('Sin datos suficientes para decir qué hace.'), null);
  // What says something stays as it is, with its own «aunque», its «pero» and its semicolons.
  for (const line of ['Gas del Sur distribuye gas licuado y gas natural en Chile, Perú y Colombia, para hogares, comercios e industrias.',
    'Opera dos faenas en Antofagasta; la segunda partió este año, aunque todavía a media capacidad.',
    'Responde por la seguridad de las faenas, pero no decide las compras.',
    'Entrega evidencia digital de cada inspección a sus clientes.']) assert.equal(withoutSourceTalk(line), line);
  assert.equal(withoutSourceTalk(''), null);
  assert.equal(withoutSourceTalk(null), null);
});

test('a contact is recognised by its initials and by a tint of its own, the same in the app and in its emails', () => {
  assert.equal(dropInitials({ name: 'Pedro Araya Soto' }), 'PA');
  assert.equal(dropInitials({ name: 'Claudio Sa***s' }), 'CS', 'a surname the search hid still gives its letter');
  assert.equal(dropInitials({ name: 'ángela' }), 'Á');
  assert.equal(dropInitials({ name: '  ' }), '·');
  const tints = ['6accdbfcd5f5d80001cf6901', '6accdbfcd5f5d80001cf6902', 'lf_1', ''].map(id => dropTint(id, 6));
  assert.ok(tints.every(tint => Number.isInteger(tint) && tint >= 0 && tint < 6));
  assert.equal(dropTint('6accdbfcd5f5d80001cf6901', 6), dropTint('6accdbfcd5f5d80001cf6901', 6));
});

test('the search by company, said to the person: how many companies fit, how many were opened, and the industries it widened to', () => {
  assert.equal(accountsLine(undefined), null);
  assert.equal(accountsLine({ fit: 0, opened: 0 }), null);
  assert.equal(accountsLine({ fit: 84, opened: 12 }), 'Buscamos por empresa: 84 empresas calzan con lo que vendes y hoy abrimos 12 para traer a su gente, no solo a quien tiene el cargo exacto.');
  assert.equal(accountsLine({ fit: 1, opened: 0 }), 'Buscamos por empresa: 1 empresa calza con lo que vendes.');
  assert.match(accountsLine({ fit: 9, opened: 3, expanded: ['Construcción', 'Sanitarias'] })!, /De tus rubros ya te mostramos a casi todos, así que sumamos rubros vecinos: Construcción y Sanitarias\.$/);
  assert.match(whyText({ title: 'Gerente HSE', industry: null, city: 'Temuco', expanded: 'Construcción' }, { titles: ['Gerente HSE'], industries: ['Minería'], locations: ['Chile'], sizes: [], source: 'perfil' }),
    /^Su cargo es de los que buscas\. Su empresa es de un rubro vecino a los tuyos \(construcción\)/);
});


test('the subject for someone who has not opened the app names the first contact and that the work is done (18 nov)', () => {
  const one = { title: 'Gerente HSE', company: 'Minera Andina', draft: { subject: 'Brigadas', body: 'Hola' } };
  assert.equal(dropSubject([one, one, one], { away: true }), 'Gerente HSE en Minera Andina y 2 contactos más, con su correo ya escrito');
  assert.equal(dropSubject([one, one], { away: true }), 'Gerente HSE en Minera Andina y 1 contacto más, con su correo ya escrito');
  assert.equal(dropSubject([{ title: 'Gerente HSE', company: 'Minera Andina' }, { title: 'Jefe', company: 'Otra' }], { away: true }), 'Gerente HSE en Minera Andina y 1 contacto más, elegidos para ti');
  // Without a title or a company, or too long for a subject: the count.
  assert.equal(dropSubject([{ title: null, company: null, draft: {} }, one, one] as any, { away: true }), '3 contactos con su correo ya escrito');
  assert.equal(dropSubject([{ ...one, title: 'Gerente Corporativo de Seguridad, Salud Ocupacional y Medio Ambiente para Latinoamérica', company: 'Compañía Minera del Pacífico' }, one], { away: true }), '2 contactos con su correo ya escrito');
  // One contact, and the usual email, read as before.
  assert.equal(dropSubject([one], { away: true }), 'Tu contacto de hoy: Gerente HSE en Minera Andina');
  assert.equal(dropSubject([one, one]), '2 contactos nuevos para ti');
  // What answers in the conversation carries the subject the drop kept, or the usual one.
  assert.equal(dropThreadSubject({ criteria: { subject: 'Gerente HSE en Minera Andina y 1 contacto más, con su correo ya escrito' }, items: [one, one] }), 'Gerente HSE en Minera Andina y 1 contacto más, con su correo ya escrito');
  assert.equal(dropThreadSubject({ criteria: {}, items: [one, one] }), '2 contactos nuevos para ti');
  assert.equal(dropThreadSubject({ items: [one, one] }), '2 contactos nuevos para ti');
});

// 27 Nov 2026: the six people who made 94 % of a team's reveals had saved 2 of the 280 contacts recommended to them.
const reveals = (count: number, row: { title?: string; industry?: string; country?: string; size?: number; phone?: boolean }) => Array.from({ length: count }, () => ({ ...row }));

test('what a person reveals says where they look, for whom, in which companies and whether they call', () => {
  const habits = dropHabits([
    ...reveals(11, { title: 'Gerente de Personas', industry: 'Logística', country: 'Chile', size: 900, phone: true }),
    ...reveals(5, { title: 'Human Resources Manager', industry: 'Minería', country: 'Chile', size: 3000, phone: true }),
    ...reveals(4, { title: 'General Manager', industry: 'Alimentos', country: 'Chile', size: 400, phone: true }),
    ...reveals(1, { title: 'Analista de reclutamiento y selección en una empresa | RR. HH., atención al cliente y gestión de indicadores', industry: 'Banca', country: 'Peru', size: 60 }),
  ])!;
  assert.equal(habits.contacts, 21);
  assert.deepEqual(habits.places, ['Chile'], 'one contact in Peru of twenty-one is not «Perú»');
  assert.deepEqual(habits.titles, ['Gerente de Personas', 'Human Resources Manager', 'General Manager'], 'a headline pasted as a title is nobody\'s role');
  assert.deepEqual(habits.industries, ['Logística', 'Minería', 'Alimentos'], 'an industry seen once came along with a contact');
  assert.equal(habits.phone, true);
  assert.deepEqual(dropHabits(reveals(10, { title: 'Head of HR', country: 'Peru' }))!.places, ['Perú'], 'written as «Perfil» writes it');
  assert.deepEqual(dropHabits([...reveals(6, { country: 'Chile' }), ...reveals(4, { country: 'Peru' })])!.places, ['Chile', 'Perú'], 'two countries when both hold a fifth');
  assert.equal(dropHabits(reveals(8, { country: 'Chile', phone: true }))!.phone, true);
  assert.equal(dropHabits([...reveals(6, { country: 'Chile' }), ...reveals(4, { country: 'Chile', phone: true })])!.phone, false, 'less than half with the phone is not someone who calls');
  assert.equal(dropHabits(reveals(7, { title: 'Gerente de Personas', country: 'Colombia' })), null, 'seven contacts say nothing yet');
});

test('a customer follows what its person reveals: the country, the roles they look for, more industries, and no size they do not keep to', () => {
  const declared = personDropCriteria({ roles: 'Gerente de Personas, Gerente de Recursos Humanos, Jefe de Reclutamiento y Selección, Gerente de Operaciones, Jefe de Operaciones',
    industries: 'Retail, Logística', locations: 'Chile', size: '51-200' }, null)!;
  const habits = dropHabits([
    ...reveals(10, { title: 'Human Resources Manager', industry: 'Retail', country: 'Colombia', size: 150 }),
    ...reveals(6, { title: 'Directora de Talento Humano', industry: 'Energía', country: 'Colombia', size: 2000 }),
    ...reveals(4, { title: 'Head of Human Talent', industry: 'Energía', country: 'Colombia', size: 9000 }),
    ...reveals(2, { title: 'Coordinadora de Selección y Competencias', industry: 'Energía', country: 'Ecuador', size: 700 }),
  ]);
  const levels = { alta: 0.74, media: 0.16, base: 0.1 };
  const mine = followHabits(declared, habits)!;
  assert.deepEqual(mine.locations, ['Colombia'], 'not the Chile of the «Perfil»');
  assert.deepEqual(mine.titles, ['Gerente de Personas', 'Gerente de Recursos Humanos', 'Human Resources Manager', 'Directora de Talento Humano', 'Head of Human Talent'],
    'operations and recruitment, which this person does not reveal, are left out; the titles revealed most come in');
  assert.deepEqual(mine.industries, ['Energía', 'Retail', 'Logística'], 'the ones revealed most go first; one no family knows by its name here stays');
  assert.deepEqual(mine.sizes, [], 'ten of twenty-two companies are of 51 to 200: the size is not what this person keeps to');
  assert.deepEqual(mine.habits, { contacts: 22, levels }, 'with how what they reveal splits between management, heads of area and staff');
  assert.equal(mine.source, 'perfil');

  assert.equal(followHabits(declared, null), declared, 'without habits the customer is as it was');
  const local = followHabits({ ...declared, locations: ['Antofagasta'] }, habits)!;
  assert.deepEqual(local.locations, ['Antofagasta'], 'a «Perfil» that names a city keeps it: a country would be wider than what was asked');
  const within = followHabits(declared, dropHabits(reveals(20, { title: 'Gerente de Operaciones', country: 'Chile', size: 120, phone: true })))!;
  assert.deepEqual([within.sizes, within.titles.includes('Gerente de Operaciones'), within.titles.includes('Gerente de Personas'), within.habits],
    [['51,200'], true, false, { contacts: 20, phone: true, levels: { alta: 0.79, media: 0.1, base: 0.1 } }], 'someone who does keep to the size, looks for operations and calls');
  // 3 Dec 2026: twelve reveals, one of them an «Operations Manager» and one a «Recruiter», had taken three of the five declared roles.
  const few = followHabits(declared, dropHabits([...reveals(10, { title: 'Head of Human Resources', country: 'Chile' }), ...reveals(1, { title: 'Operations Manager', country: 'Chile' }),
    ...reveals(1, { title: 'Recruiter', country: 'Chile' })]))!;
  assert.deepEqual(few.titles, [...declared.titles], 'twelve reveals add to a customer, they do not take from it');
  // With enough of them, a title in English counts for the area of the declared one.
  const english = followHabits(declared, dropHabits([...reveals(17, { title: 'Head of Human Resources', country: 'Chile' }), ...reveals(3, { title: 'Operations Manager', country: 'Chile' })]))!;
  assert.deepEqual([english.titles.includes('Gerente de Operaciones'), english.titles.includes('Jefe de Reclutamiento y Selección')], [true, false]);
  assert.deepEqual(followHabits({ ...declared, titles: ['Gerente General'] }, habits)!.titles.slice(0, 1), ['Gerente General'], 'a title that names a level and no area stays');
  assert.deepEqual(followHabits(null, habits), { titles: ['Human Resources Manager', 'Directora de Talento Humano', 'Head of Human Talent'], industries: ['Energía', 'Retail'],
    locations: ['Colombia'], sizes: [], source: 'contactos', habits: { contacts: 22, levels } }, 'nobody declared a customer: what the person reveals is one');
  const same = followHabits({ ...declared, industries: ['Logística'] }, dropHabits(reveals(9, { title: 'Gerente de Personas', industry: 'logistics & supply chain', country: 'Chile' })),
    label => label.toLowerCase().startsWith('log') ? 'logistics' : label)!;
  assert.deepEqual(same.industries, ['Logística'], 'the same industry under two names is one');
});

test('the declared industries nobody of them is revealed in give way to the ones the person works', () => {
  // 30 Dec 2026: thirteen people had the company's five industries in their «Perfil», and got retail and mining whatever they revealed.
  const key = (label: string) => ({ Retail: 'retail', 'Logística': 'logistics & supply chain', Manufactura: 'machinery', 'Minería': 'mining & metals', 'Construcción': 'construction', 'Energía': 'oil & energy' } as Record<string, string>)[label] ?? label.toLowerCase();
  const declared: DropCriteria = { titles: ['Gerente General'], industries: ['Retail', 'Logística', 'Manufactura', 'Minería', 'Construcción', 'Servicios de siempre'], locations: ['Chile'], sizes: [], source: 'perfil' };
  const shown = [...reveals(8, { industry: 'Packaging & containers' }), ...reveals(5, { industry: 'Farming' }), ...reveals(4, { industry: 'Plastics' }), ...reveals(3, { industry: 'Food production' }), ...reveals(1, { industry: 'Retail' })];
  assert.deepEqual(followHabits(declared, dropHabits(shown), key)!.industries, ['Packaging & containers', 'Farming', 'Plastics', 'Food production', 'Manufactura', 'Servicios de siempre'],
    'manufacturing is what packaging and plastics are; retail, once in twenty-one, is not what they work; one the search has no name for stays');
  assert.deepEqual(followHabits(declared, dropHabits(shown.slice(0, 15)), key)!.industries.slice(0, 5), declared.industries.slice(0, 5), 'fifteen reveals add, they do not take away');
  const energy = followHabits({ ...declared, industries: ['Energía', 'Retail'] }, dropHabits([...reveals(12, { industry: 'Utilities' }), ...reveals(9, { industry: 'Oil & energy' })]), key)!;
  assert.deepEqual(energy.industries, ['Utilities', 'Energía'], 'one the person named goes by their name, and once');
  assert.deepEqual(followHabits(declared, dropHabits(reveals(25, { title: 'Gerente General' })), key)!.industries, declared.industries, 'reveals without an industry say nothing of it');
});

test('the fit says the industry once it is known, though the search did not bring it', () => {
  const unknown = [{ criterion: 'Cargo', theirs: 'Gerente', wanted: 'Gerente', match: 'yes' as const }, { criterion: 'Rubro', theirs: 'Sin dato', wanted: 'Retail', match: 'unknown' as const }];
  const row = (industry: string | null, same?: (wanted: string) => boolean | 'related') => fitWithIndustry({ industry, fit: unknown as any }, ['Retail'], same)!.map(entry => [entry.criterion, entry.theirs, entry.match]);
  assert.deepEqual(row('Retail'), [['Cargo', 'Gerente', 'yes'], ['Rubro', 'Retail', 'yes']]);
  assert.deepEqual(row('Supermercados', () => 'related')[1], ['Rubro', 'Supermercados', 'partial'], 'one of the same family is in part it');
  assert.deepEqual(row('Minería', () => false)[1], ['Rubro', 'Minería', 'no']);
  assert.deepEqual(row(null)[1], ['Rubro', 'Sin dato', 'unknown']);
  assert.equal(fitWithIndustry({ industry: 'Retail' }, ['Retail']), undefined);
});

test('the level of a title, and how what a person reveals splits between levels', () => {
  assert.deepEqual(['Gerente de Personas', 'Human Resources Manager', 'Head of People', 'Directora Ejecutiva', 'Chief Executive Officer', 'CEO'].map(titleLevel), Array(6).fill('alta'));
  assert.deepEqual(['Jefe de Reclutamiento y Selección', 'Chief of Operations', 'Subgerente de Personas', 'Sub Gerente de Operaciones', 'Coordinadora de Atracción de Talento', 'Team Lead'].map(titleLevel),
    Array(6).fill('media'), '«Chief of Operations» is how the search writes «Jefe de Operaciones»');
  assert.deepEqual(['Analista Senior de Selección', 'Recruitment and Selection Analyst', 'Psychologist', 'Key Account Manager', 'HR Business Partner', 'Asistente del Gerente General', 'Head Hunter'].map(titleLevel),
    Array(7).fill('base'), 'the first word that names a level says it');
  assert.deepEqual(['Public Relations', 'Coach Magíster Habilidades Directivas', '', null].map(titleLevel), [null, null, null, null]);

  assert.equal(levelShares(Array(7).fill('Analista de Selección')), null, 'seven titles say nothing yet');
  const staff = levelShares([...Array(30).fill('Analista de Selección'), ...Array(12).fill('Coordinadora de Talento'), ...Array(6).fill('Gerente de Personas'), ...Array(20).fill('Public Relations')])!;
  assert.deepEqual(staff, { alta: 0.16, media: 0.26, base: 0.58 }, 'of the 48 titles that name a level');
  assert.deepEqual([levelCaps(staff, 6), levelCaps(staff, 3)], [{ alta: 1, media: 2, base: 4 }, { alta: 1, media: 1, base: 2 }], 'the share of a drop each level may take, rounded up');
  // Ten titles say less than fifty: each level starts with three.
  assert.deepEqual(levelShares([...Array(8).fill('Gerente de Personas'), ...Array(2).fill('Analista')]), { alta: 0.58, media: 0.16, base: 0.26 });
});

test('a drop keeps to the levels its person reveals', () => {
  // 3 Dec 2026: 127 reveals spread over management, heads of area and staff, and five «Gerente de Personas» of six that morning.
  const scores = new Map<string, DropScore>();
  const scored = (id: string, title: string, score: DropScore) => { const item = candidate(id, `Empresa ${id}`, { title }); scores.set(item.leadId, score); return item; };
  const pool = [
    ...['1', '2', '3', '4', '5', '6'].map((id, index) => scored(id, 'Gerente de Personas', { titleClass: 'exact', score: 90 - index })),
    scored('11', 'Subgerente de Personas', { titleClass: 'similar', score: 74 }), scored('12', 'Jefa de Selección', { titleClass: 'similar', score: 70 }),
    scored('13', 'Jefe de Personas', { titleClass: 'similar', score: 50 }),
    scored('21', 'Analista de Selección', { titleClass: 'similar', score: 78, role: 'refer' }), scored('22', 'Psychologist', { titleClass: 'related', score: 72, role: 'refer' }),
    scored('23', 'Recruiter', { titleClass: 'related', score: 66, role: 'refer' }),
  ];
  const scoreOf = (_person: string, item: DropCandidate) => scores.get(item.leadId) ?? null;
  const titlesOf = (own: DropCriteria, size = 6) => pickRankedDrops(pool, ['ana'], none(), size, { criteriaOf: () => own, scoreOf }).get('ana')!.map(item => item.title);
  assert.deepEqual(titlesOf(criteria), ['Gerente de Personas', 'Gerente de Personas', 'Gerente de Personas', 'Gerente de Personas', 'Analista de Selección', 'Psychologist'],
    'without habits, whoever decides and two ways in, as before');
  const spread: DropCriteria = { ...criteria, habits: { contacts: 127, levels: { alta: 0.31, media: 0.29, base: 0.4 } } };
  assert.deepEqual(titlesOf(spread), ['Gerente de Personas', 'Gerente de Personas', 'Subgerente de Personas', 'Jefa de Selección', 'Analista de Selección', 'Psychologist'],
    'two of management, two heads of area and the staff in the last slots: a head of area at 50 would not have taken the place of a manager');
  const managers: DropCriteria = { ...criteria, habits: { contacts: 80, levels: { alta: 0.86, media: 0.09, base: 0.05 } } };
  assert.deepEqual(titlesOf(managers), ['Gerente de Personas', 'Gerente de Personas', 'Gerente de Personas', 'Gerente de Personas', 'Analista de Selección', 'Gerente de Personas'],
    'someone who reveals management gets management, and one of the staff at most');
});

test('a drop mixes the kinds of role of the customer', () => {
  // 3 Dec 2026: six «Chief of Operations» of six for someone whose «Perfil» also names human resources and recruitment.
  const own: DropCriteria = { ...criteria, titles: ['Gerente de Personas', 'Gerente de Recursos Humanos', 'Jefe de Reclutamiento y Selección', 'Jefe de Operaciones'] };
  const scores = new Map<string, DropScore>();
  const scored = (id: string, title: string, score: number, titleClass: DropScore['titleClass'] = 'exact') => {
    const item = candidate(id, `Empresa ${id}`, { title }); scores.set(item.leadId, { titleClass, score }); return item; };
  const operations = ['1', '2', '3', '4', '5', '6', '7'].map((id, index) => scored(id, 'Chief of Operations', 90 - index));
  const people = [scored('11', 'Head of People', 70), scored('12', 'Gerente de Recursos Humanos', 68), scored('13', 'HR Manager', 66)];
  const recruiting = [scored('21', 'Recruitment and Selection Manager', 62), scored('22', 'Jefa de Selección', 40)];
  const scoreOf = (_person: string, item: DropCandidate) => scores.get(item.leadId) ?? null;
  const titlesOf = (pool: DropCandidate[], size: number, mine = own) => pickRankedDrops(pool, ['ana'], none(), size, { criteriaOf: () => mine, scoreOf }).get('ana')!.map(item => item.title);
  assert.deepEqual(titlesOf([...operations, ...people, ...recruiting], 6),
    ['Chief of Operations', 'Chief of Operations', 'Head of People', 'Gerente de Recursos Humanos', 'Recruitment and Selection Manager', 'Chief of Operations'],
    'two of each of the three kinds while there is someone worth offering: a «Jefa de Selección» at 40 does not take the place of operations at 88');
  assert.deepEqual(titlesOf([...operations, ...people, ...recruiting], 3), ['Chief of Operations', 'Head of People', 'Recruitment and Selection Manager'], 'one of each in a drop of three');
  assert.deepEqual(titlesOf(operations, 3), ['Chief of Operations', 'Chief of Operations', 'Chief of Operations'], 'with nobody of another kind, the best there is');
  // A customer of one kind of role is chosen by score alone, as before.
  assert.deepEqual(titlesOf([...operations, ...people], 3, { ...own, titles: ['Jefe de Operaciones'] }), ['Chief of Operations', 'Chief of Operations', 'Chief of Operations']);
});

test('the judge\'s replacements keep the drop\'s mix: each place goes to a reserve of its own kind of role and level', () => {
  // 7 Dec 2026: three replacements taken from the first reserves left a drop mixed by the finder with five heads of operations of six.
  const own: DropCriteria = { ...criteria, titles: ['Gerente de Personas', 'Jefe de Reclutamiento y Selección', 'Jefe de Operaciones'] };
  const item = (id: string, title: string) => ({ leadId: `l${id}`, title });
  const low = [item('1', 'Gerente de Personas'), item('2', 'Jefa de Selección')];
  const spares = [item('11', 'Chief of Operations'), item('12', 'COO'), item('13', 'Head of Human Resources'), item('14', 'Jefe de Reclutamiento'), item('15', 'Analista de Selección')];
  assert.deepEqual(sparesFor(low, spares, own).map(spare => spare.title),
    ['Head of Human Resources', 'Jefe de Reclutamiento', 'Analista de Selección', 'Chief of Operations', 'COO'],
    'same kind and level first, then same kind at another level, then the finder\'s order');
  // The judge passed only some, the best first.
  assert.deepEqual(pairReplacements(low, [item('11', 'Chief of Operations'), item('15', 'Analista de Selección'), item('13', 'Head of Human Resources')], own)
    .map(spare => spare.title), ['Head of Human Resources', 'Analista de Selección'], 'of its kind, even at another level, before operations');
  assert.deepEqual(pairReplacements(low, [item('11', 'Chief of Operations')], own).map(spare => spare.title), ['Chief of Operations'],
    'with nobody of its kind, the best left: a place is never left empty for the mix');
  assert.deepEqual(pairReplacements(low, [], own), []);
  // «COO» is of operations: it counts against operations\' share of a drop.
  const scores = new Map<string, DropScore>();
  const scored = (id: string, title: string, score: number) => { const one = candidate(id, `Empresa ${id}`, { title }); scores.set(one.leadId, { titleClass: 'exact', score }); return one; };
  const pool = [scored('1', 'COO', 90), scored('2', 'Chief Operating Officer', 88), scored('3', 'Chief of Operations', 86), scored('4', 'Gerente de Personas', 70),
    scored('5', 'Jefe de Reclutamiento', 66), scored('6', 'Gerente de RRHH', 64)];
  const picked = pickRankedDrops(pool, ['ana'], none(), 6, { criteriaOf: () => own, scoreOf: (_person, one) => scores.get(one.leadId) ?? null }).get('ana')!.map(one => one.title);
  assert.deepEqual(picked, ['COO', 'Chief Operating Officer', 'Gerente de Personas', 'Jefe de Reclutamiento', 'Gerente de RRHH', 'Chief of Operations'],
    'two of operations while there are others: the third comes last, when nobody else is left');
});

test('someone who calls gets first, among contacts as good, the ones whose direct phone the search has', () => {
  const pool = [candidate('1', 'A', { provider: 'apollo' }), candidate('2', 'B', { provider: 'apollo', hasPhone: true }), candidate('3', 'C', { provider: 'apollo', hasPhone: true })];
  const scores: Record<string, number> = { A: 80, B: 74, C: 60 };
  const scoreOf = (_person: string, item: DropCandidate): DropScore => ({ titleClass: 'exact', score: scores[item.company!] });
  const calls: DropCriteria = { ...criteria, habits: { contacts: 20, phone: true } };
  const first = (own: DropCriteria) => pickRankedDrops(pool, ['ana'], none(), 1, { criteriaOf: () => own, scoreOf }).get('ana')![0].company;
  assert.equal(first(calls), 'B', 'six points behind, with a phone to call');
  assert.equal(first(criteria), 'A', 'for whoever writes, the best fit as before');
  assert.equal(first({ ...calls, habits: { contacts: 20 } }), 'A');
  // Twenty points behind is a poor fit: a phone does not put it first.
  assert.equal(pickRankedDrops([pool[0], pool[2]], ['ana'], none(), 1, { criteriaOf: () => calls, scoreOf }).get('ana')![0].company, 'A');
  // The search by title (a team of one contact): the phone Apollo only says it has goes first for whoever calls, and for nobody else.
  const plain = (own: DropCriteria) => assignDrops([candidate('1', 'A', { provider: 'apollo' }), candidate('2', 'B', { provider: 'apollo', hasPhone: true, title: 'Jefe de Bodega' })], ['ana'], none(), own).get('ana')![0].company;
  assert.deepEqual([plain(calls), plain(criteria)], ['B', 'A']);
});

test('the morning email offers the phones first to whoever asks for them with every contact', () => {
  const items = ['1', '2', '3'].map(id => ({ ...candidate(id, `Empresa ${id}`), provider: 'apollo' as const, why: 'Calza con tu cliente ideal.', research: [], draft: null }));
  const link = 'https://app.example.test/contactos/' + 'a'.repeat(48);
  const usual = dropEmailSection(items as never, 'drop-1', 'https://app.example.test', { link });
  const calls = dropEmailSection(items as never, 'drop-1', 'https://app.example.test', { link, phoneFirst: true });
  const order = (text: string, first: string, second: string) => text.indexOf(first) >= 0 && text.indexOf(first) < text.indexOf(second);
  assert.ok(order(usual.text, 'Enriquecer los 3 · 3 créditos', 'Con sus teléfonos · 24 créditos'), usual.text);
  assert.ok(order(calls.text, 'Enriquecer los 3 con teléfono · 24 créditos', 'Solo sus correos · 3 créditos'), calls.text);
  assert.ok(calls.text.includes(`Enriquecer los 3 con teléfono · 24 créditos: ${dropBulkHref(link, true)}`) && calls.text.includes(`Solo sus correos · 3 créditos: ${dropBulkHref(link, false)}`));
  assert.ok(!calls.html.includes('Con sus teléfonos'), 'one main button, and the other way next to it');
});

test('one drop a day per person, in their largest team; one in each for whoever has a plan of their own in several (22 dic)', () => {
  const members = [['a', 'ana'], ['b', 'ana'], ['b', 'ben'], ['b', 'eva'], ['a', 'eva'], ['c', 'eva']].map(([organizationId, userId]) => ({ organizationId, userId }));
  const run = (owned: string[], done: Record<string, string[]> = {}, idle: string[] = []) => Object.fromEntries(dropWorkspaces(members, {
    due: (org, user) => !idle.includes(`${org}:${user}`), owned: (org, user) => owned.includes(`${org}:${user}`),
    done: new Map(Object.entries(done).map(([user, orgs]) => [user, new Set(orgs)])),
  }));
  assert.deepEqual(run([]), { ana: ['b'], ben: ['b'], eva: ['b'] }, 'as always: the one with most people');
  assert.deepEqual(run(['a:ana']), { ana: ['b'], ben: ['b'], eva: ['b'] }, 'a plan of their own in one changes nothing');
  assert.deepEqual(run(['a:eva', 'c:eva']), { ana: ['b'], ben: ['b'], eva: ['a', 'c'] }, 'theirs, and not the team plan of the third');
  assert.deepEqual(run(['a:eva', 'c:eva'], { eva: ['a'], ana: ['a'] }), { ben: ['b'], eva: ['c'] }, 'a later run makes only the one missing; anyone else has theirs already');
  assert.deepEqual(run(['a:eva', 'c:eva'], { eva: ['a', 'c'] }), { ana: ['b'], ben: ['b'] });
  assert.deepEqual(run(['a:eva', 'c:eva'], {}, ['c:eva', 'b:eva']), { ana: ['b'], ben: ['b'], eva: ['a'] }, 'only one of theirs has contacts today');
});
