/**
 * The name a workspace goes by in the selector. Signing up creates one for each person, called «Ana Soto's Organization» (the
 * database trigger writes it so), and next to their company's it read as one more company: someone moved their search there by
 * mistake and worked a day outside their team (30 Dec 2026). While it is only theirs and keeps that name, it says what it is.
 */
export const PERSONAL_WORKSPACE = 'Espacio personal';
export const workspaceName = (organization: { name: string; memberCount: number }) =>
  organization.memberCount <= 1 && /['’]s Organization$/i.test(organization.name.trim()) ? PERSONAL_WORKSPACE : organization.name;
