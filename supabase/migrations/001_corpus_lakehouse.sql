-- CORPUS production Medallion lakehouse.
-- Packet-1 local migration file. NOT applied remotely by this change.
-- Idempotent Postgres for Supabase. `@corpus/engine` stays pure; mapping happens in Edge adapters.

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------------
-- Bronze: append-only events
-- ---------------------------------------------------------------------------

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  ts timestamptz not null default now(),
  source text not null check (source in ('watch','shell','drop','upload','clip','mcp','manual','system')),
  kind text not null check (kind in ('touch','watch','read','run','note','file','ai','verify','sticky','capsule')),
  artifact_id uuid,
  concept_id uuid,
  evidence text not null default 'none' check (evidence in ('none','claimed','proof')),
  payload jsonb not null default '{}',
  idem_key text,
  unique (user_id, idem_key)
);

create index if not exists events_user_ts_desc on public.events(user_id, ts desc);
create index if not exists events_user_concept_ts on public.events(user_id, concept_id, ts);
create unique index if not exists events_user_idem_unique on public.events(user_id, idem_key) where idem_key is not null;

-- `events.artifact_id` / `events.concept_id` are added after referenced tables exist.
-- They are intentionally not cross-table FKs in Packet-1 because `@corpus` emits
-- stable string ids (`art_...`, `evt_...`, slugs); adapters map to UUIDs.

create or replace function public.forbid_mutation()
returns trigger
language plpgsql
as $$
begin
  if current_setting('corpus.purge', true) = 'on' then
    return old;
  end if;
  raise exception 'events are append-only';
end;
$$;

drop trigger if exists events_no_mutation on public.events;
create trigger events_no_mutation
before update or delete on public.events
for each row execute function public.forbid_mutation();

-- ---------------------------------------------------------------------------
-- Silver
-- ---------------------------------------------------------------------------

create table if not exists public.artifacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  engine_id text,
  lineage_key text not null,
  version int not null default 1 check (version >= 1),
  content_hash text not null check (length(content_hash) > 0),
  kind text not null check (length(kind) > 0),
  title text not null check (length(title) > 0),
  origin_path text,
  excerpt text,
  meta jsonb not null default '{}',
  tsv tsvector generated always as (
    to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(excerpt,''))
  ) stored,
  first_seen timestamptz not null default now(),
  last_touched timestamptz not null default now(),
  unique (user_id, content_hash),
  unique (user_id, lineage_key, version)
);

create index if not exists artifacts_user_lineage on public.artifacts(user_id, lineage_key, version desc);
create index if not exists artifacts_tsv_gin on public.artifacts using gin(tsv);
create index if not exists artifacts_title_trgm_gin on public.artifacts using gin(title gin_trgm_ops);

create table if not exists public.concepts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  slug text not null check (length(slug) > 0),
  title text not null check (length(title) > 0),
  module text not null check (length(module) > 0),
  parent_id uuid references public.concepts(id) on delete set null,
  weight_hours numeric not null default 0 check (weight_hours >= 0),
  keywords text[] not null default '{}',
  seed_questions jsonb not null default '[]',
  approved boolean not null default true,
  source text not null default 'seed' check (source in ('seed','user','ai')),
  unique (user_id, slug)
);

create index if not exists concepts_user_module on public.concepts(user_id, module);
create index if not exists concepts_approved on public.concepts(user_id, approved) where approved = true;

create table if not exists public.concept_links (
  user_id uuid not null references auth.users on delete cascade,
  artifact_id uuid not null references public.artifacts(id) on delete cascade,
  concept_id uuid not null references public.concepts(id) on delete cascade,
  confidence real not null check (confidence >= 0 and confidence <= 1),
  method text not null check (method in ('rule','llm','user')),
  primary key (artifact_id, concept_id)
);

create index if not exists concept_links_user on public.concept_links(user_id);
create index if not exists concept_links_concept on public.concept_links(concept_id);

-- Add FKs for Bronze once Silver targets exist. Not destructive; null allowed.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'events_artifact_id_fkey') then
    alter table public.events
      add constraint events_artifact_id_fkey
      foreign key (artifact_id) references public.artifacts(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'events_concept_id_fkey') then
    alter table public.events
      add constraint events_concept_id_fkey
      foreign key (concept_id) references public.concepts(id) on delete set null;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Gold
-- ---------------------------------------------------------------------------

create table if not exists public.concept_state (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  concept_id uuid not null references public.concepts(id) on delete cascade,
  status text not null check (status in ('none','ghost','borrowed','owned')),
  band text not null check (band in ('fresh','fading','rotting')),
  last_reinforced_at timestamptz not null,
  stability_days real not null default 0 check (stability_days >= 0),
  reinforcements int not null default 0 check (reinforcements >= 0),
  valid_from timestamptz not null,
  valid_to timestamptz,
  cause_event_id uuid references public.events(id) on delete set null
);

create unique index if not exists one_current_state on public.concept_state(user_id, concept_id) where valid_to is null;
create index if not exists concept_state_user_concept_valid on public.concept_state(user_id, concept_id, valid_from, valid_to);

create table if not exists public.daily_sheets (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  tz text not null default 'Asia/Kolkata',
  stats jsonb not null,
  summary text,
  capsule jsonb,
  closed_at timestamptz,
  primary key (user_id, day)
);

create table if not exists public.stickies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  kind text not null check (kind in ('insight','todo','stuck','plan')),
  author text not null check (author in ('ai','rule','user')),
  body text not null check (length(body) > 0),
  rule_id text,
  artifact_id uuid references public.artifacts(id) on delete set null,
  concept_id uuid references public.concepts(id) on delete set null,
  status text not null default 'open' check (status in ('open','done','snoozed')),
  pinned boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists stickies_user_day on public.stickies(user_id, day);
create index if not exists stickies_rule_concept on public.stickies(user_id, rule_id, concept_id);

create table if not exists public.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  name text,
  token_hash text not null unique check (length(token_hash) > 0),
  scopes text[] not null default '{read}',
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists mcp_tokens_user on public.mcp_tokens(user_id);

create table if not exists public.pipeline_runs (
  id bigserial primary key,
  user_id uuid not null references auth.users on delete cascade,
  stage text not null,
  ok boolean not null,
  n_in int,
  n_out int,
  ms int,
  error text,
  ts timestamptz not null default now()
);

create index if not exists pipeline_runs_user_ts on public.pipeline_runs(user_id, ts desc);

-- ---------------------------------------------------------------------------
-- RLS: strict user ownership. mcp_tokens has no client SELECT policy.
-- ---------------------------------------------------------------------------

alter table public.events enable row level security;
alter table public.artifacts enable row level security;
alter table public.concepts enable row level security;
alter table public.concept_links enable row level security;
alter table public.concept_state enable row level security;
alter table public.daily_sheets enable row level security;
alter table public.stickies enable row level security;
alter table public.mcp_tokens enable row level security;
alter table public.pipeline_runs enable row level security;

-- events: SELECT + INSERT only. No UPDATE/DELETE policies. append-only trigger too.
drop policy if exists events_select_own on public.events;
create policy events_select_own on public.events for select using (user_id = auth.uid());
drop policy if exists events_insert_own on public.events;
create policy events_insert_own on public.events for insert with check (user_id = auth.uid());

drop policy if exists artifacts_all_own on public.artifacts;
create policy artifacts_all_own on public.artifacts for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists concepts_all_own on public.concepts;
create policy concepts_all_own on public.concepts for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists concept_links_all_own on public.concept_links;
create policy concept_links_all_own on public.concept_links for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists concept_state_all_own on public.concept_state;
create policy concept_state_all_own on public.concept_state for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists daily_sheets_all_own on public.daily_sheets;
create policy daily_sheets_all_own on public.daily_sheets for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists stickies_all_own on public.stickies;
create policy stickies_all_own on public.stickies for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists pipeline_runs_all_own on public.pipeline_runs;
create policy pipeline_runs_all_own on public.pipeline_runs for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- mcp_tokens: no client SELECT. Service role inside Edge Functions reads token_hash.
drop policy if exists mcp_tokens_insert_own on public.mcp_tokens;
create policy mcp_tokens_insert_own on public.mcp_tokens for insert with check (user_id = auth.uid());
drop policy if exists mcp_tokens_update_own on public.mcp_tokens;
create policy mcp_tokens_update_own on public.mcp_tokens for update using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke select on public.mcp_tokens from authenticated;
revoke select (token_hash) on public.mcp_tokens from authenticated;
grant insert, update on public.mcp_tokens to authenticated;

-- ---------------------------------------------------------------------------
-- Right to erase: append-only events can be purged only by SECURITY DEFINER.
-- ---------------------------------------------------------------------------

create or replace function public.purge_user()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'purge_user requires auth.uid()';
  end if;

  perform set_config('corpus.purge', 'on', true);

  delete from public.concept_links where user_id = auth.uid();
  delete from public.concept_state where user_id = auth.uid();
  delete from public.stickies where user_id = auth.uid();
  delete from public.daily_sheets where user_id = auth.uid();
  delete from public.events where user_id = auth.uid();
  delete from public.artifacts where user_id = auth.uid();
  delete from public.concepts where user_id = auth.uid();
  delete from public.mcp_tokens where user_id = auth.uid();
  delete from public.pipeline_runs where user_id = auth.uid();
end;
$$;

revoke all on function public.purge_user() from public;
grant execute on function public.purge_user() to authenticated;

create or replace function public.list_my_mcp_tokens()
returns table(
  id uuid,
  name text,
  scopes text[],
  created_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select id, name, scopes, created_at, last_used_at, revoked_at
  from public.mcp_tokens
  where user_id = auth.uid()
  order by created_at desc;
$$;

revoke all on function public.list_my_mcp_tokens() from public;
grant execute on function public.list_my_mcp_tokens() to authenticated;

create or replace function public.revoke_mcp_token(p_token_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.mcp_tokens
     set revoked_at = coalesce(revoked_at, now())
   where id = p_token_id
     and user_id = auth.uid();
  return found;
end;
$$;

revoke all on function public.revoke_mcp_token(uuid) from public;
grant execute on function public.revoke_mcp_token(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Anonymous/first-time workspace seeding.
-- p_syllabus matches seed/syllabus.cdac-pgcp-bda.json.
-- p_seed_events matches seed/demo-events.json `events`.
-- ---------------------------------------------------------------------------

create or replace function public.seed_user_workspace(p_syllabus jsonb, p_seed_events jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_concept jsonb;
  v_event jsonb;
  v_artifact_id uuid;
  v_concept_id uuid;
  v_kind text;
  v_lineage_key text;
  v_origin_path text;
  v_title text;
  v_text text;
  v_meta jsonb;
  v_source text;
  v_evidence text;
  v_event_kind text;
  v_idem_key text;
  v_ts timestamptz;
  v_concept_slug text;
  v_days_ago int;
  v_hour_ist text;
begin
  if v_user_id is null then
    raise exception 'seed_user_workspace requires auth.uid()';
  end if;

  if p_syllabus is not null then
    for v_concept in select * from jsonb_array_elements(coalesce(p_syllabus->'concepts','[]'::jsonb))
    loop
      insert into public.concepts(
        user_id, slug, title, module, parent_id, weight_hours, keywords,
        seed_questions, approved, source
      )
      values(
        v_user_id,
        v_concept->>'slug',
        coalesce(v_concept->>'title', v_concept->>'slug'),
        coalesce(v_concept->>'module','unknown'),
        null,
        coalesce(nullif(v_concept->>'weightHours','')::numeric, nullif(v_concept->>'weight_hours','')::numeric, 0),
        coalesce(
          (select array_agg(x) from jsonb_array_elements_text(coalesce(v_concept->'keywords','[]'::jsonb)) x),
          '{}'
        ),
        case
          when jsonb_typeof(coalesce(v_concept->'seed_questions','[]'::jsonb)) = 'array'
            then v_concept->'seed_questions'
          when jsonb_typeof(coalesce(v_concept->'seedQuestions','[]'::jsonb)) = 'array'
            then v_concept->'seedQuestions'
          else '[]'::jsonb
        end,
        coalesce((v_concept->>'approved')::boolean, true),
        case when v_concept->>'source' in ('seed','user','ai') then v_concept->>'source' else 'seed' end
      )
      on conflict (user_id, slug) do update set
        title = excluded.title,
        module = excluded.module,
        weight_hours = excluded.weight_hours,
        keywords = excluded.keywords,
        seed_questions = excluded.seed_questions,
        approved = excluded.approved,
        source = excluded.source;
    end loop;
  end if;

  -- @corpus ConceptNode `parentId` slug -> concepts.id UUID.
  update public.concepts c
     set parent_id = p.id
    from jsonb_array_elements(coalesce(p_syllabus->'concepts','[]'::jsonb)) src
    join public.concepts p
      on p.user_id = v_user_id
     and p.slug = src->>'parentId'
   where c.user_id = v_user_id
     and c.slug = src->>'slug';

  if p_seed_events is not null then
    for v_event in select * from jsonb_array_elements(coalesce(p_seed_events->'events', p_seed_events, '[]'::jsonb))
    loop
      v_kind := coalesce(v_event->>'kind','other');
      v_lineage_key := coalesce(v_event->>'lineageKey', v_event->>'lineage_key', v_kind || ':untitled');
      v_origin_path := coalesce(v_event->>'originPath', v_event->>'origin_path', v_event->>'origin');
      v_title := coalesce(v_event->>'title','Untitled');
      v_text := coalesce(v_event->>'text','');
      v_meta := coalesce(v_event->'meta','{}'::jsonb);
      v_source := coalesce(v_event->>'source','manual');
      v_evidence := coalesce(v_event->>'evidence','none');
      v_event_kind := coalesce(v_event->>'eventKind', v_event->>'event_kind', v_event->>'kind', 'file');
      v_idem_key := coalesce(v_event->>'idemKey', v_event->>'idem_key', md5(v_event::text));
      v_concept_slug := coalesce(v_event->>'conceptSlug', v_event->>'concept_slug', v_event->>'manualConceptSlug');
      v_days_ago := coalesce(nullif(v_event->>'daysAgo','')::int, nullif(v_event->>'days_ago','')::int, 0);
      v_hour_ist := coalesce(v_event->>'hourIST', v_event->>'hour_ist');

      if v_source not in ('watch','shell','drop','upload','clip','mcp','manual','system') then
        v_source := 'manual';
      end if;
      if v_evidence not in ('none','claimed','proof') then
        v_evidence := 'none';
      end if;
      if v_event_kind not in ('touch','watch','read','run','note','file','ai','verify','sticky','capsule') then
        v_event_kind := 'file';
      end if;

      -- Asia/Kolkata anchor; `daysAgo` + `hourIST`. `hourIST` may be 'HH:MM' or number.
      v_ts := timezone('Asia/Kolkata', (timezone('Asia/Kolkata', now())::date - v_days_ago)::timestamp);
      if v_hour_ist is not null and length(v_hour_ist) > 0 then
        if v_hour_ist ~ '^[0-9]{1,2}(:[0-9]{2})?$' then
          v_ts := timezone(
            'Asia/Kolkata',
            (timezone('Asia/Kolkata', now())::date - v_days_ago)::timestamp
              + (case
                   when v_hour_ist ~ ':' then v_hour_ist::time::interval
                   else make_interval(hours => v_hour_ist::int)
                 end)
          );
        end if;
      end if;

      insert into public.artifacts(
        user_id, engine_id, lineage_key, version, content_hash, kind, title,
        origin_path, excerpt, meta, first_seen, last_touched
      )
      values(
        v_user_id,
        null,
        v_lineage_key,
        greatest(coalesce(nullif(v_meta->>'version','')::int,1),1),
        'seed_' || md5(v_lineage_key || '|' || coalesce(v_meta->>'version','1') || '|' || v_text),
        v_kind,
        v_title,
        v_origin_path,
        left(v_text, 16000),
        v_meta,
        v_ts,
        v_ts
      )
      on conflict (user_id, lineage_key, version) do update set
        title = excluded.title,
        origin_path = excluded.origin_path,
        excerpt = excluded.excerpt,
        meta = excluded.meta,
        last_touched = excluded.last_touched
      returning id into v_artifact_id;

      select id into v_concept_id
        from public.concepts
       where user_id = v_user_id
         and slug = v_concept_slug
       limit 1;

      insert into public.events(
        user_id, ts, source, kind, artifact_id, concept_id, evidence, payload, idem_key
      )
      values(
        v_user_id,
        v_ts,
        v_source,
        v_event_kind,
        v_artifact_id,
        v_concept_id,
        v_evidence,
        coalesce(v_event->'payload','{}'::jsonb)
          || jsonb_build_object(
               'seed', true,
               'daysAgo', v_days_ago,
               'hourIST', v_hour_ist,
               'meta', v_meta,
               'conceptSlug', v_concept_slug
             ),
        v_idem_key
      )
      on conflict (user_id, idem_key) do nothing;

      if v_concept_id is not null and v_artifact_id is not null then
        insert into public.concept_links(user_id, artifact_id, concept_id, confidence, method)
        values(
          v_user_id,
          v_artifact_id,
          v_concept_id,
          case when v_event->>'manualConceptSlug' is not null or v_event->>'conceptSlug' is not null then 1.0 else 0.5 end,
          case when v_event->>'manualConceptSlug' is not null or v_event->>'conceptSlug' is not null then 'user' else 'rule' end
        )
        on conflict (artifact_id, concept_id) do update set
          confidence = excluded.confidence,
          method = excluded.method;
      end if;
    end loop;
  end if;
end;
$$;

revoke all on function public.seed_user_workspace(jsonb, jsonb) from public;
grant execute on function public.seed_user_workspace(jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime (Supabase-managed publication). Guarded for idempotency.
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  begin
    alter publication supabase_realtime add table public.events;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.stickies;
  exception when duplicate_object then null;
  end;
end $$;
