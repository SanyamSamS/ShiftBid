-- ShiftBid initial schema.
-- The database is the only record of who holds which line. Every rule that must
-- never break (one line per bidder, one bidder per line, an add-only audit log)
-- is enforced here as well as in the application.

create extension if not exists pgcrypto;

create table employers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,            -- short workplace code typed at sign-in
  name text not null,
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key default gen_random_uuid(),
  employer_id uuid not null references employers(id),
  emp_no text not null,
  last_name text not null,
  first_name text not null default '',
  email text,
  phone text,
  role text not null check (role in ('employee', 'admin', 'union')),
  password_hash text,
  activation_code text,                 -- one-time code for first sign-in; cleared once used
  lang text not null default 'en' check (lang in ('en', 'fr')),
  created_at timestamptz not null default now(),
  unique (employer_id, emp_no)
);

create table auth_sessions (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index on auth_sessions (user_id);

create table bids (
  id uuid primary key default gen_random_uuid(),
  employer_id uuid not null references employers(id),
  name text not null,                   -- e.g. "Summer 2026"
  group_code text not null,             -- e.g. "T1-FT"
  state text not null default 'draft'
    check (state in ('draft', 'published', 'active', 'paused', 'completed', 'archived')),
  timezone text not null default 'America/Toronto',
  first_slot_at timestamptz,            -- when slot 1 opens
  slot_seconds int not null default 60 check (slot_seconds between 15 and 3600),
  day_start time not null default '08:00',
  day_end time not null default '18:00',
  bid_dates date[] not null default '{}',  -- days bidding runs; empty = every day
  paused_at timestamptz,
  paused_slot_remaining_ms bigint,
  public_token text not null unique default encode(gen_random_bytes(12), 'hex'),
  public_enabled boolean not null default true,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create index on bids (employer_id);

create table lines (
  id uuid primary key default gen_random_uuid(),
  bid_id uuid not null references bids(id) on delete cascade,
  line_no int not null,
  start_time text not null default '',  -- the sheet's START TIME column, as written
  pattern text not null default '',     -- 5x2, 4x3, 2x5 ...
  hours numeric(5,2) not null default 0,
  qual text,                            -- L-SPQ: qualification the line requires, if any
  unique (bid_id, line_no)
);

create table line_days (
  line_id uuid not null references lines(id) on delete cascade,
  dow smallint not null check (dow between 0 and 6),  -- 0 = Sunday
  start_hhmm text not null,
  end_hhmm text not null,
  area text not null,
  post text not null default '',
  primary key (line_id, dow)
);

create table bidders (
  id uuid primary key default gen_random_uuid(),
  bid_id uuid not null references bids(id) on delete cascade,
  user_id uuid not null references users(id),
  rank int not null,
  seniority_date date not null,
  quals text[] not null default '{}',
  restrictions text[] not null default '{}',  -- codes this bidder may not take, e.g. {HBS}
  bilingual boolean not null default false,
  notes text not null default '',
  proxy_user_id uuid references users(id),
  slot_start timestamptz,
  unique (bid_id, user_id),
  unique (bid_id, rank) deferrable initially immediate
);
create index on bidders (bid_id, slot_start);

create table favourites (
  bidder_id uuid not null references bidders(id) on delete cascade,
  line_id uuid not null references lines(id) on delete cascade,
  position int not null,
  primary key (bidder_id, line_id)
);

create table assignments (
  id uuid primary key default gen_random_uuid(),
  bid_id uuid not null references bids(id) on delete cascade,
  bidder_id uuid not null references bidders(id) on delete cascade,
  line_id uuid not null references lines(id) on delete cascade,
  method text not null check (method in ('picked', 'late', 'proxy', 'auto', 'admin')),
  actor_user_id uuid references users(id),
  request_key text,                      -- one-time key from the client; a repeat returns this row
  created_at timestamptz not null default now(),
  unique (bid_id, bidder_id),            -- one line per bidder
  unique (bid_id, line_id),              -- one bidder per line
  unique (bid_id, request_key)
);

create table audit_log (
  seq bigserial primary key,
  employer_id uuid not null references employers(id),
  bid_id uuid references bids(id),
  at timestamptz not null default clock_timestamp(),
  actor_user_id uuid references users(id),
  action text not null,
  detail jsonb not null default '{}',
  reason text,
  prev_hash text not null,
  hash text not null
);
create index on audit_log (bid_id, seq);

-- The audit log is add-only: refuse every update and delete, whoever asks.
create function audit_log_is_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'audit_log is append-only';
end $$;
create trigger audit_log_no_update before update or delete on audit_log
  for each row execute function audit_log_is_append_only();
create trigger audit_log_no_truncate before truncate on audit_log
  for each statement execute function audit_log_is_append_only();
