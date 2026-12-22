-- Recommended contacts (22 dic 2026): one person's own plan may ask for up to 20 contacts a day, twice what it did, for someone
-- whose whole job is to work them. The team's plan (organizations.lead_drop_size) keeps its maximum of 10. Only the check
-- changes: no row is touched, and every row there already is within the new range.
alter table public.lead_drop_person_plans drop constraint if exists lead_drop_person_plans_size_check;
alter table public.lead_drop_person_plans add constraint lead_drop_person_plans_size_check check (lead_drop_size between 1 and 20);
