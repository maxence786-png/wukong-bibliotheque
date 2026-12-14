-- Schéma de départ pour Supabase SQL Editor.
-- À déployer seulement après création du projet et revue des politiques d'accès.
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  organization_id uuid references public.organizations(id) on delete set null,
  display_name text,
  role text not null default 'instructor' check (role in ('admin','instructor')),
  created_at timestamptz not null default now()
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  description text,
  sort_order integer not null default 0,
  unique (organization_id, name)
);

create table if not exists public.techniques (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  name_fr text not null,
  name_zh text,
  pinyin text,
  category_id uuid references public.categories(id) on delete set null,
  difficulty text not null default 'Débutant' check (difficulty in ('Débutant','Intermédiaire','Avancé')),
  description text,
  steps text,
  tags text[] not null default '{}',
  source_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.technique_media (
  id uuid primary key default gen_random_uuid(),
  technique_id uuid not null references public.techniques(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  storage_path text,
  external_url text,
  media_type text not null,
  file_name text,
  file_size bigint,
  created_at timestamptz not null default now(),
  check (storage_path is not null or external_url is not null)
);

alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.techniques enable row level security;
alter table public.technique_media enable row level security;

-- Fonction utilitaire SECURITY DEFINER pour éviter une récursion RLS
-- lorsqu'une politique doit connaître l'organisation de l'utilisateur connecté.
create or replace function public.current_user_organization_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select organization_id from public.profiles where id = auth.uid()
$$;

revoke all on function public.current_user_organization_id() from public;
grant execute on function public.current_user_organization_id() to authenticated;

create policy "profile read own row" on public.profiles
for select to authenticated using (id = auth.uid());

create policy "organization read own organization" on public.organizations
for select to authenticated using (id = public.current_user_organization_id());

create policy "categories read organization" on public.categories
for select to authenticated using (organization_id = public.current_user_organization_id());

create policy "techniques read organization" on public.techniques
for select to authenticated using (organization_id = public.current_user_organization_id());

create policy "media read organization" on public.technique_media
for select to authenticated using (organization_id = public.current_user_organization_id());

-- Important : les politiques d'écriture (INSERT/UPDATE/DELETE), l'invitation
-- des instructeurs, l'administration et le stockage Supabase seront définis
-- dans une migration ultérieure et testés avant toute mise en production.
