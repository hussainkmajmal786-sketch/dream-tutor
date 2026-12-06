-- Dream Tutor — Phase 1 schema: profiles, subjects, picks, uploads, job queue.
-- Privacy rule (design §4/§5): every student-owned row and file is visible only
-- to its owner. Enforced here with RLS, not only in app code.

-- ── profiles ────────────────────────────────────────────────────────────────
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  language_pref text not null default 'en' check (language_pref in ('en', 'ml-en')),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "own profile: read" on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy "own profile: update" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, nullif(new.raw_user_meta_data ->> 'name', ''));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ── subjects (catalogue; written only by migrations/seed) ─────────────────────
create table public.subjects (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  university text not null default 'KTU',
  branch text not null default 'ECE',
  semester int not null default 4,
  -- false until checked against the official KTU syllabus PDF
  verified boolean not null default false,
  sort int not null default 0
);
alter table public.subjects enable row level security;
create policy "subjects: read when signed in" on public.subjects for select to authenticated using (true);

-- ── student_subjects (a student's picks) ──────────────────────────────────────
create table public.student_subjects (
  user_id uuid not null references public.profiles (id) on delete cascade,
  subject_id uuid not null references public.subjects (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, subject_id)
);
alter table public.student_subjects enable row level security;
create policy "own picks: read" on public.student_subjects for select to authenticated
  using (user_id = (select auth.uid()));
create policy "own picks: add" on public.student_subjects for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "own picks: remove" on public.student_subjects for delete to authenticated
  using (user_id = (select auth.uid()));

-- ── uploads (metadata; the file lives in storage bucket "notes") ──────────────
create table public.uploads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- restrict: un-picking or retiring a subject must never delete notes
  subject_id uuid not null references public.subjects (id) on delete restrict,
  kind text not null check (kind in ('notes', 'question_paper', 'reference')),
  storage_path text not null unique,
  original_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  status text not null default 'pending' check (status in ('pending', 'uploaded', 'failed')),
  created_at timestamptz not null default now(),
  uploaded_at timestamptz
);
create index uploads_user_recent on public.uploads (user_id, created_at desc);
alter table public.uploads enable row level security;
create policy "own uploads: read" on public.uploads for select to authenticated
  using (user_id = (select auth.uid()));
create policy "own uploads: create pending in own folder for a picked subject"
  on public.uploads for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'pending'
    and uploaded_at is null
    and storage_path like (select auth.uid())::text || '/%'
    and exists (
      select 1 from public.student_subjects ss
      where ss.user_id = (select auth.uid()) and ss.subject_id = uploads.subject_id
    )
  );
-- No update/delete policies: status changes only through confirm_upload().

-- ── jobs (queue for the 24×7 worker; service role only) ───────────────────────
create table public.jobs (
  id bigserial primary key,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  run_after timestamptz not null default now(),
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now()
);
create index jobs_ready on public.jobs (run_after) where status = 'queued';
alter table public.jobs enable row level security; -- no policies: clients can't see it

create function public.enqueue_ingest() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.jobs (kind, payload) values ('ingest_upload', jsonb_build_object('upload_id', new.id));
  return new;
end $$;
create trigger on_upload_ready after update of status on public.uploads
  for each row when (new.status = 'uploaded' and old.status is distinct from 'uploaded')
  execute function public.enqueue_ingest();

-- Owner marks their pending upload as uploaded (file must exist) or failed.
create function public.confirm_upload(p_upload_id uuid, p_ok boolean) returns public.uploads
language plpgsql security definer set search_path = '' as $$
declare
  u public.uploads;
begin
  select * into u from public.uploads
  where id = p_upload_id and user_id = auth.uid()
  for update;
  if not found then
    raise exception 'upload not found' using errcode = 'P0002';
  end if;
  if u.status <> 'pending' then
    raise exception 'upload not pending' using errcode = 'P0001';
  end if;
  if p_ok and not exists (
    select 1 from storage.objects o where o.bucket_id = 'notes' and o.name = u.storage_path
  ) then
    raise exception 'file missing in storage' using errcode = 'P0001';
  end if;

  update public.uploads
     set status = case when p_ok then 'uploaded' else 'failed' end,
         uploaded_at = case when p_ok then now() end
   where id = u.id
  returning * into u;
  return u;
end $$;
revoke execute on function public.confirm_upload(uuid, boolean) from public, anon;
grant execute on function public.confirm_upload(uuid, boolean) to authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.enqueue_ingest() from public, anon, authenticated;

-- ── storage: private "notes" bucket, one folder per student ───────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('notes', 'notes', false, 26214400,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'])
on conflict (id) do nothing;

create policy "notes: owner uploads into own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'notes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "notes: owner reads own folder" on storage.objects for select to authenticated
  using (bucket_id = 'notes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "notes: owner deletes own files" on storage.objects for delete to authenticated
  using (bucket_id = 'notes' and (storage.foldername(name))[1] = (select auth.uid())::text);
