-- =============================================================================
-- FIE — migration 0006: once someone has a real company, their demo goes.
--
-- Run once per Supabase project, after 0005, in the SQL editor with the role
-- selector on "postgres". All or nothing.
--
-- What it does
--   1. demo_open(): no exception for the platform owner any more. Someone who
--      belongs to a real company is treated as its CEO / member, with no
--      demo. Pilot-admin tools (requests, approvals, reset links) unchanged.
--   2. A trigger: when someone joins a real company (approval, invitation,
--      being added), the demo companies they created are deleted.
--   3. Once now: deletes the demo companies of everyone who already belongs
--      to a real company.
--   4. Feedback outlives its author's account: if a sign-in account is ever
--      deleted, their feedback is kept (author left blank) instead of being
--      deleted with it. (Removing a team member never deletes their account:
--      api/access.js locks a PIN member's sign-in for good instead.)
--
-- Existing data: deletes DEMO companies only (is_demo = true: fictional
-- sample data such as "Sankofa Homes (Demo)"), and only those created by
-- someone who belongs to a real company. Real companies, their records and
-- their payments are never touched. Each removal is noted in the person's
-- real company's audit log. feedback.user_id becomes optional; no rows change.
-- =============================================================================

begin;

create or replace function public.demo_open()
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (
    select 1 from company_members m join companies c on c.id = m.company_id
    where m.user_id = auth.uid() and not c.is_demo
  );
$$;

-- Delete the demo companies a person created, once they belong to a real one.
create or replace function public.remove_demos_of(p_user uuid, p_company uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_demo record;
begin
  for v_demo in select id, name from companies where created_by = p_user and is_demo loop
    delete from companies where id = v_demo.id and is_demo;
    perform public.audit_admin(p_company, p_user, 'demo.removed', v_demo.name);
  end loop;
end $$;

create or replace function public.remove_demo_on_join()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is not null and not (select is_demo from companies where id = new.company_id) then
    perform public.remove_demos_of(new.user_id, new.company_id);
  end if;
  return new;
end $$;

drop trigger if exists remove_demo_on_join on public.company_members;
create trigger remove_demo_on_join after insert or update of company_id, user_id, status on public.company_members
  for each row execute function public.remove_demo_on_join();

-- Everyone who already belongs to a real company.
do $$
declare r record;
begin
  for r in
    select distinct on (m.user_id) m.user_id, m.company_id
    from company_members m join companies c on c.id = m.company_id
    where not c.is_demo and exists (select 1 from companies d where d.created_by = m.user_id and d.is_demo)
    order by m.user_id, m.joined_at
  loop
    perform public.remove_demos_of(r.user_id, r.company_id);
  end loop;
end $$;

revoke execute on function public.remove_demos_of(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.remove_demo_on_join() from public, anon, authenticated;

alter table public.feedback alter column user_id drop not null;
alter table public.feedback drop constraint if exists feedback_user_id_fkey;
alter table public.feedback add constraint feedback_user_id_fkey foreign key (user_id) references auth.users(id) on delete set null;

insert into public.fie_migrations (name) values ('0006_demo_closed_for_everyone_with_a_company');

commit;
