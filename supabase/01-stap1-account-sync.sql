-- Receptenapp, stap 1: account en sync van eigen recepten.
-- Plakken in Supabase: SQL Editor > New query > Run.
-- Veilig om opnieuw te draaien.

-- Profielen (naam bij een account)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
drop policy if exists "profiel zelf lezen" on public.profiles;
create policy "profiel zelf lezen" on public.profiles
  for select using (auth.uid() = id);
drop policy if exists "profiel zelf maken" on public.profiles;
create policy "profiel zelf maken" on public.profiles
  for insert with check (auth.uid() = id);
drop policy if exists "profiel zelf wijzigen" on public.profiles;
create policy "profiel zelf wijzigen" on public.profiles
  for update using (auth.uid() = id);

-- Recepten. Het recept zelf staat als JSON in 'data' (zelfde vorm als lokaal).
-- Verwijderen gebeurt zacht (deleted = true), zodat andere apparaten het ook merken.
create table if not exists public.recipes (
  id text primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data jsonb not null,
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists recipes_owner_updated on public.recipes(owner_id, updated_at);
alter table public.recipes enable row level security;
drop policy if exists "eigen recepten lezen" on public.recipes;
create policy "eigen recepten lezen" on public.recipes
  for select using (auth.uid() = owner_id);
drop policy if exists "eigen recepten maken" on public.recipes;
create policy "eigen recepten maken" on public.recipes
  for insert with check (auth.uid() = owner_id);
drop policy if exists "eigen recepten wijzigen" on public.recipes;
create policy "eigen recepten wijzigen" on public.recipes
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
drop policy if exists "eigen recepten verwijderen" on public.recipes;
create policy "eigen recepten verwijderen" on public.recipes
  for delete using (auth.uid() = owner_id);

-- updated_at altijd door de server laten zetten (klokken van apparaten wijken af).
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists recipes_updated_at on public.recipes;
create trigger recipes_updated_at before insert or update on public.recipes
  for each row execute function public.set_updated_at();

-- Foto-opslag: bucket 'fotos', elke gebruiker in een eigen map <user-id>/...
insert into storage.buckets (id, name, public)
values ('fotos', 'fotos', false)
on conflict (id) do nothing;
drop policy if exists "eigen fotos lezen" on storage.objects;
create policy "eigen fotos lezen" on storage.objects
  for select using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "eigen fotos uploaden" on storage.objects;
create policy "eigen fotos uploaden" on storage.objects
  for insert with check (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "eigen fotos wijzigen" on storage.objects;
create policy "eigen fotos wijzigen" on storage.objects
  for update using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "eigen fotos verwijderen" on storage.objects;
create policy "eigen fotos verwijderen" on storage.objects
  for delete using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
