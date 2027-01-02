-- =============================================================================
-- FIE 0028: standalone houses are let as the house itself
--
--   A property of type "house" with one current unit had that unit under a
--   number or name of its own ("Unit H-01"). It is now called "Whole house",
--   and FIE shows the property's name instead of a unit number.
--
-- Existing data: renames only that unit. Houses let in parts (two or more
-- current units) or by the bed, and archived units, are left alone. Leases,
-- charges and payments refer to the unit by id, so none of them change.
-- Run it after the matching version of the app is live.
-- =============================================================================

begin;

with house as materialized (
  select s.company_id, min(u.x ->> 'id') as unit_id
  from workspace_sections s
  cross join lateral jsonb_array_elements(coalesce(s.data -> 'properties', '[]'::jsonb)) p(x)
  join lateral jsonb_array_elements(coalesce(s.data -> 'units', '[]'::jsonb)) u(x) on u.x ->> 'propertyId' = p.x ->> 'id'
  where s.section = 'structure' and p.x ->> 'type' = 'house' and coalesce(u.x ->> 'archivedAt', '') = ''
  group by s.company_id, p.x ->> 'id'
  having count(*) = 1 and bool_and(coalesce(u.x ->> 'room', '') = '' and u.x ->> 'label' is distinct from 'Whole house')
), changed as (
  update workspace_sections s set version = s.version + 1, updated_at = now(), updated_by = null,
    data = jsonb_set(s.data, '{units}', (
      select jsonb_agg(case when exists (select 1 from house h where h.company_id = s.company_id and h.unit_id = e.x ->> 'id')
        then e.x || '{"label": "Whole house"}'::jsonb else e.x end order by e.n)
      from jsonb_array_elements(s.data -> 'units') with ordinality e(x, n)))
  where s.section = 'structure' and s.company_id in (select company_id from house)
  returning s.company_id
)
update workspaces w set version = w.version + 1, updated_at = now(), updated_by = null
where w.company_id in (select company_id from changed);

insert into public.fie_migrations (name) values ('0028_whole_houses');

commit;
