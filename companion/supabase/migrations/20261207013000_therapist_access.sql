-- Who may change a home's words.
--
-- The set-targets edge function hashes the x-therapist-token header and
-- compares it with the digest stored here, so the token itself never lives
-- on the server. RLS is on and there are no policies: only the service role
-- (used inside the edge function) can read this table.
--
-- Register a home with:  node companion/scripts/new-token.mjs <home_id>
-- which writes the token to companion/.env and prints the insert below.

create table if not exists public.therapist_access (
  home_id      text primary key,
  token_sha256 text not null check (token_sha256 ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz not null default now()
);

alter table public.therapist_access enable row level security;
revoke all on public.therapist_access from anon, authenticated;

comment on table public.therapist_access is
  'SHA-256 digests of therapist tokens, one per home. Service role only.';
