-- Receptenapp, stap 2: kringen, uitnodigen en recepten delen.
-- Plakken in Supabase: SQL Editor > New query > Run. Eerst stap 1 gedraaid hebben.
-- Veilig om opnieuw te draaien.

-- ---------- Tabellen ----------

create table if not exists public.circles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 60),
  created_by uuid not null default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.circle_members (
  circle_id uuid not null references public.circles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'lid' check (role in ('beheerder', 'lid')),
  display_name text not null default '',
  joined_at timestamptz not null default now(),
  primary key (circle_id, user_id)
);
create index if not exists circle_members_user on public.circle_members(user_id);

create table if not exists public.recipe_shares (
  recipe_id text not null references public.recipes(id) on delete cascade,
  circle_id uuid not null references public.circles(id) on delete cascade,
  shared_at timestamptz not null default now(),
  primary key (recipe_id, circle_id)
);
create index if not exists recipe_shares_circle on public.recipe_shares(circle_id);

create table if not exists public.invites (
  code text primary key,
  circle_id uuid not null references public.circles(id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now()
);

-- ---------- Hulpfuncties (omzeilen RLS om kringelkringen te voorkomen) ----------

create or replace function public.is_member(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_members where circle_id = c and user_id = auth.uid());
$$;

create or replace function public.is_admin(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_members where circle_id = c and user_id = auth.uid() and role = 'beheerder');
$$;

create or replace function public.can_see_recipe(rid text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from recipe_shares s join circle_members m on m.circle_id = s.circle_id
    where s.recipe_id = rid and m.user_id = auth.uid()
  );
$$;

create or replace function public.owns_recipe(rid text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from recipes where id = rid and owner_id = auth.uid());
$$;

-- ---------- Rechten (Row Level Security) ----------

alter table public.circles enable row level security;
drop policy if exists "kring zien als lid" on public.circles;
create policy "kring zien als lid" on public.circles for select using (public.is_member(id));
drop policy if exists "kring wijzigen als beheerder" on public.circles;
create policy "kring wijzigen als beheerder" on public.circles for update using (public.is_admin(id));
drop policy if exists "kring opheffen als beheerder" on public.circles;
create policy "kring opheffen als beheerder" on public.circles for delete using (public.is_admin(id));
-- Aanmaken gaat via create_circle().

alter table public.circle_members enable row level security;
drop policy if exists "leden zien als lid" on public.circle_members;
create policy "leden zien als lid" on public.circle_members for select using (public.is_member(circle_id));
drop policy if exists "rol wijzigen als beheerder" on public.circle_members;
create policy "rol wijzigen als beheerder" on public.circle_members for update
  using (public.is_admin(circle_id) or user_id = auth.uid())
  with check (public.is_admin(circle_id) or (user_id = auth.uid() and role = 'lid') or (user_id = auth.uid() and public.is_admin(circle_id)));
-- Lid worden en verlaten gaan via accept_invite() en leave_circle(); verwijderen door beheerder via remove_member().

alter table public.recipe_shares enable row level security;
drop policy if exists "delen zien als lid" on public.recipe_shares;
create policy "delen zien als lid" on public.recipe_shares for select using (public.is_member(circle_id) or public.owns_recipe(recipe_id));
drop policy if exists "eigen recept delen" on public.recipe_shares;
create policy "eigen recept delen" on public.recipe_shares for insert with check (public.owns_recipe(recipe_id) and public.is_member(circle_id));
drop policy if exists "delen stoppen" on public.recipe_shares;
create policy "delen stoppen" on public.recipe_shares for delete using (public.owns_recipe(recipe_id) or public.is_admin(circle_id));

alter table public.invites enable row level security;
drop policy if exists "uitnodigingen zien als beheerder" on public.invites;
create policy "uitnodigingen zien als beheerder" on public.invites for select using (public.is_admin(circle_id));
drop policy if exists "uitnodigen als beheerder" on public.invites;
create policy "uitnodigen als beheerder" on public.invites for insert with check (public.is_admin(circle_id) and created_by = auth.uid());
drop policy if exists "uitnodiging intrekken als beheerder" on public.invites;
create policy "uitnodiging intrekken als beheerder" on public.invites for delete using (public.is_admin(circle_id));

-- Gedeelde recepten mogen leden van de kring lezen (niet wijzigen).
drop policy if exists "gedeelde recepten lezen" on public.recipes;
create policy "gedeelde recepten lezen" on public.recipes for select using (public.can_see_recipe(id));

-- Foto's van gedeelde recepten mogen leden ook zien.
drop policy if exists "gedeelde fotos lezen" on storage.objects;
create policy "gedeelde fotos lezen" on storage.objects for select using (
  bucket_id = 'fotos' and exists (
    select 1 from public.recipes r
    where r.data->>'photoPath' = storage.objects.name and public.can_see_recipe(r.id)
  )
);

-- ---------- Functies die de app aanroept ----------

create or replace function public.create_circle(circle_name text, my_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if auth.uid() is null then raise exception 'Niet ingelogd'; end if;
  insert into circles (name, created_by) values (trim(circle_name), auth.uid()) returning id into cid;
  insert into circle_members (circle_id, user_id, role, display_name) values (cid, auth.uid(), 'beheerder', coalesce(trim(my_name), ''));
  return cid;
end $$;

-- Wat staat er in een uitnodiging? Mag ook zonder account (om te tonen voor welke kring het is).
create or replace function public.invite_info(invite_code text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'circle_id', c.id,
    'circle_name', c.name,
    'invited_by', coalesce((select display_name from circle_members where circle_id = c.id and user_id = i.created_by), ''),
    'expired', i.expires_at < now(),
    'member', exists (select 1 from circle_members where circle_id = c.id and user_id = auth.uid())
  )
  from invites i join circles c on c.id = i.circle_id
  where i.code = invite_code;
$$;

create or replace function public.accept_invite(invite_code text, my_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if auth.uid() is null then raise exception 'Niet ingelogd'; end if;
  select circle_id into cid from invites where code = invite_code and expires_at > now();
  if cid is null then raise exception 'Deze uitnodiging is verlopen of ingetrokken'; end if;
  insert into circle_members (circle_id, user_id, role, display_name)
  values (cid, auth.uid(), 'lid', coalesce(trim(my_name), ''))
  on conflict (circle_id, user_id) do nothing;
  return cid;
end $$;

-- Iemand gaat weg (zelf of verwijderd door een beheerder): diens gedeelde recepten verdwijnen
-- uit de kring, en er blijft altijd een beheerder over.
create or replace function public.drop_member(c uuid, u uuid) returns void
language plpgsql security definer set search_path = public as $$
declare next_admin uuid;
begin
  delete from recipe_shares s using recipes r
    where s.circle_id = c and s.recipe_id = r.id and r.owner_id = u;
  delete from circle_members where circle_id = c and user_id = u;
  if not exists (select 1 from circle_members where circle_id = c) then
    delete from circles where id = c;
  elsif not exists (select 1 from circle_members where circle_id = c and role = 'beheerder') then
    select user_id into next_admin from circle_members where circle_id = c order by joined_at limit 1;
    update circle_members set role = 'beheerder' where circle_id = c and user_id = next_admin;
  end if;
end $$;
revoke all on function public.drop_member(uuid, uuid) from public, anon, authenticated;

create or replace function public.leave_circle(c uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(c) then raise exception 'Je bent geen lid van deze kring'; end if;
  perform public.drop_member(c, auth.uid());
end $$;

create or replace function public.remove_member(c uuid, u uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin(c) then raise exception 'Alleen een beheerder kan iemand verwijderen'; end if;
  perform public.drop_member(c, u);
end $$;

grant execute on function public.invite_info(text) to anon, authenticated;
grant execute on function public.create_circle(text, text), public.accept_invite(text, text),
  public.leave_circle(uuid), public.remove_member(uuid, uuid) to authenticated;

-- Wordt een recept verwijderd, dan stopt het delen ook.
create or replace function public.unshare_deleted() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.deleted then delete from recipe_shares where recipe_id = new.id; end if;
  return new;
end $$;
drop trigger if exists recipes_unshare_deleted on public.recipes;
create trigger recipes_unshare_deleted after update of deleted on public.recipes
  for each row execute function public.unshare_deleted();
