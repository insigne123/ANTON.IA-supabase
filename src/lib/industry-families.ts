/**
 * Which industries sell to each other's kind of company: the ones a person who names one would also call theirs («Manufactura» is
 * packaging, plastics and chemicals too; «Energía», the utilities and the renewables). By the names the search uses
 * (server/leads-finder/actor-enums.ts), plus the words people write that have no name there («Industrial»). An industry may be in
 * two: building materials are made and are built with. Pure.
 */
const FAMILIES: ReadonlyArray<ReadonlySet<string>> = [
  ['retail', 'supermarkets', 'apparel & fashion', 'consumer goods', 'luxury goods & jewelry', 'cosmetics', 'sporting goods', 'consumer electronics', 'furniture'],
  ['wholesale', 'import & export', 'international trade & development', 'business supplies & equipment'],
  ['food production', 'food & beverages', 'farming', 'agriculture', 'wine & spirits', 'fishery', 'dairy', 'ranching', 'tobacco'],
  ['restaurants', 'hospitality', 'leisure, travel & tourism', 'events services', 'entertainment', 'recreational facilities & services', 'gambling & casinos', 'sports'],
  ['machinery', 'industrial automation', 'mechanical or industrial engineering', 'electrical/electronic manufacturing', 'plastics', 'packaging & containers', 'chemicals', 'textiles',
    'paper & forest products', 'building materials', 'glass, ceramics & concrete', 'furniture', 'semiconductors', 'shipbuilding', 'railroad manufacture', 'automotive', 'industrial', 'industria', 'industrias'],
  ['logistics & supply chain', 'transportation/trucking/railroad', 'warehousing', 'package/freight delivery', 'maritime', 'airlines/aviation', 'import & export'],
  ['mining & metals'],
  ['oil & energy', 'utilities', 'renewables & environment'],
  ['construction', 'building materials', 'civil engineering', 'architecture & planning', 'glass, ceramics & concrete', 'real estate', 'commercial real estate'],
  ['financial services', 'banking', 'insurance', 'investment management', 'investment banking', 'capital markets', 'venture capital & private equity'],
  ['information technology & services', 'computer software', 'internet', 'telecommunications', 'computer & network security', 'computer hardware', 'computer networking', 'information services', 'wireless'],
  ['hospital & health care', 'medical practice', 'medical devices', 'pharmaceuticals', 'biotechnology', 'health, wellness & fitness', 'mental health care', 'alternative medicine', 'veterinary'],
  ['human resources', 'staffing & recruiting', 'outsourcing/offshoring', 'professional training & coaching'],
  ['management consulting', 'accounting', 'legal services', 'law practice', 'research', 'market research'],
  ['marketing & advertising', 'public relations & communications', 'media production', 'online media', 'broadcast media', 'newspapers', 'publishing', 'printing', 'design', 'graphic design'],
  ['education management', 'higher education', 'primary/secondary education', 'e-learning', 'professional training & coaching'],
  ['facilities services', 'environmental services', 'security & investigations', 'consumer services'],
  ['government administration', 'public safety', 'nonprofit organization management', 'civic & social organization', 'individual & family services'],
].map(names => new Set(names));

/** Whether these names are known here at all: of any other («Servicios profesionales») nothing can be said. */
export const knownIndustry = (name: string) => FAMILIES.some(family => family.has(name));
/** The same industry, or one of its family. */
export const relatedIndustries = (one: string, other: string) => one === other || FAMILIES.some(family => family.has(one) && family.has(other));
