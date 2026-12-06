-- Dream Tutor — Phase 2: read notes, index them, map them to syllabus topics.
-- Student pages/chunks are private to their owner; library chunks (user_id null)
-- are shared open-licence material. Only the worker (privileged role) writes here.

create extension if not exists vector with schema extensions;

-- ── uploads: reading progress shown on Home ─────────────────────────────────
alter table public.uploads
  add column processing text not null default 'waiting'
    check (processing in ('waiting', 'reading', 'ready', 'failed', 'deferred')),
  add column processing_error text,
  add column page_count int,
  add column low_confidence boolean not null default false;

-- ── syllabus topics ──────────────────────────────────────────────────────────
create table public.topics (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects (id) on delete cascade,
  module int not null,
  code text not null,
  title text not null,
  description text,
  embedding extensions.vector(768),
  verified boolean not null default false,
  sort int not null default 0,
  unique (subject_id, code)
);
alter table public.topics enable row level security;
create policy "topics: read when signed in" on public.topics for select to authenticated using (true);

-- ── what was read from each upload ───────────────────────────────────────────
create table public.upload_pages (
  upload_id uuid not null references public.uploads (id) on delete cascade,
  page_no int not null check (page_no >= 1),
  user_id uuid not null references public.profiles (id) on delete cascade,
  text text not null,
  source text not null check (source in ('pdf_text', 'ocr')),
  confidence real not null check (confidence between 0 and 1),
  model text,
  created_at timestamptz not null default now(),
  primary key (upload_id, page_no)
);
alter table public.upload_pages enable row level security;
create policy "own pages: read" on public.upload_pages for select to authenticated
  using (user_id = (select auth.uid()));

-- ── open-licence outside material ────────────────────────────────────────────
create table public.library_sources (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects (id) on delete cascade,
  title text not null,
  url text not null unique,
  licence text not null,
  attribution text not null,
  fetched_at timestamptz not null default now()
);
alter table public.library_sources enable row level security;
create policy "library: read when signed in" on public.library_sources for select to authenticated using (true);

-- ── searchable chunks (student notes + library) ──────────────────────────────
create table public.chunks (
  id bigserial primary key,
  user_id uuid references public.profiles (id) on delete cascade,
  upload_id uuid references public.uploads (id) on delete cascade,
  library_source_id uuid references public.library_sources (id) on delete cascade,
  subject_id uuid not null references public.subjects (id) on delete cascade,
  page_no int,
  ord int not null,
  content text not null,
  embedding extensions.vector(768),
  topic_id uuid references public.topics (id) on delete set null,
  topic_score real,
  created_at timestamptz not null default now(),
  constraint chunk_owner check (
    (upload_id is not null and library_source_id is null and user_id is not null)
    or (upload_id is null and library_source_id is not null and user_id is null)
  )
);
create index chunks_upload on public.chunks (upload_id);
create index chunks_user_subject on public.chunks (user_id, subject_id);
create index chunks_topic on public.chunks (topic_id);
create index chunks_embedding on public.chunks using hnsw (embedding extensions.vector_cosine_ops);
alter table public.chunks enable row level security;
create policy "chunks: own notes or shared library" on public.chunks for select to authenticated
  using (user_id = (select auth.uid()) or user_id is null);

-- ── AI cost ledger (measured from day 1, design §5) ──────────────────────────
create table public.ai_usage (
  id bigserial primary key,
  user_id uuid references public.profiles (id) on delete set null,
  job_id bigint,
  purpose text not null check (purpose in ('ocr', 'embed', 'syllabus')),
  provider text not null,
  model text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  units int not null default 1, -- pages for ocr, texts for embed
  cost_usd numeric(12, 6) not null default 0,
  created_at timestamptz not null default now()
);
create index ai_usage_user_day on public.ai_usage (user_id, purpose, created_at);
alter table public.ai_usage enable row level security;
create policy "own usage: read" on public.ai_usage for select to authenticated
  using (user_id = (select auth.uid()));

-- ── job claiming for the worker ──────────────────────────────────────────────
alter table public.jobs
  add column locked_by text,
  add column locked_at timestamptz,
  add column finished_at timestamptz;
create index jobs_running on public.jobs (locked_at) where status = 'running';

-- Claims due jobs (and jobs whose worker died >15 min ago) without double-claiming.
create function public.claim_jobs(p_worker text, p_limit int) returns setof public.jobs
language sql security definer set search_path = '' as $$
  update public.jobs j
     set status = 'running', attempts = j.attempts + 1, locked_by = p_worker, locked_at = now()
   where j.id in (
     select id from public.jobs
      where (status = 'queued' and run_after <= now())
         or (status = 'running' and locked_at < now() - interval '15 minutes')
      order by run_after, id
      limit p_limit
      for update skip locked
   )
  returning j.*;
$$;
revoke execute on function public.claim_jobs(text, int) from public, anon, authenticated;
grant execute on function public.claim_jobs(text, int) to service_role;
