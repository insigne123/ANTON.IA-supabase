/**
 * «Nómina: externalización de la nómina para empresas de 100 a 500 colaboradores»: whom a service is for, as a company's profile
 * writes it. It chooses the companies to recommend (server/lead-drops.ts) and the service to offer (server/lead-drop-writer.ts),
 * and it is never told to the contact. Pure.
 */
const FOR_SIZE = /,?\s*(?:pensad[oa]s?\s+|ideal(?:es)?\s+|orientad[oa]s?\s+)?(?:para|en|a)\s+(?:las\s+)?(?:empresas|compañ[ií]as|organizaciones|equipos)\s+(?:de|con|desde)\s+(?:entre\s+)?(\d[\d.]*)\s*(?:a|y|hasta|-|–)\s*(\d[\d.]*)\s+(?:colaborador(?:es|as)|trabajador(?:es|as)|personas|emplead[oa]s)/i;

/** The smallest and the largest company a service is for; null when it does not say. */
export function serviceSize(service: string): [number, number] | null {
  const [, from, to] = service.match(FOR_SIZE) || [];
  const [min, max] = [from, to].map(value => Number(String(value || '').replace(/\./g, '')));
  return min > 0 && max >= min ? [min, max] : null;
}
/** The service without whom it is for. */
export const withoutServiceSize = (service: string) => service.replace(FOR_SIZE, '').replace(/\s+/g, ' ').trim();

/**
 * The sizes to look for when everything the person sells is for a size, as the search takes them («100,500»); none when some of it
 * is for any company.
 */
export function sizesOfServices(services: string[]): string[] {
  const sizes = services.map(serviceSize);
  return sizes.length && sizes.every(size => size !== null) ? [...new Set(sizes.map(size => size!.join(',')))] : [];
}
