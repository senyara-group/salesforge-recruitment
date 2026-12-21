-- Questionnaire DISC en couleurs et pitch vidéo candidat (spécification du 14/12/2026).
-- Migration additive : ne touche à aucune table existante. Rejouable sans effet.
-- Accès uniquement par le backend (clé service) : aucune lecture directe depuis le navigateur.

create table if not exists public.disc_results (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.candidats(id) on delete cascade,
  version text not null default 'disc-swipsales-v1',
  -- Liste de { question_id, plus_option_id, moins_option_id } : 24 éléments.
  answers jsonb not null check (jsonb_typeof(answers) = 'array' and jsonb_array_length(answers) = 24),
  raw_r integer not null check (raw_r between -24 and 24),
  raw_j integer not null check (raw_j between -24 and 24),
  raw_v integer not null check (raw_v between -24 and 24),
  raw_b integer not null check (raw_b between -24 and 24),
  pct_r integer not null check (pct_r between 0 and 100),
  pct_j integer not null check (pct_j between 0 and 100),
  pct_v integer not null check (pct_v between 0 and 100),
  pct_b integer not null check (pct_b between 0 and 100),
  -- « R », ou « R-J » en cas d'égalité persistante.
  dominant text not null check (dominant ~ '^[RJVB](-[RJVB])?$'),
  secondary text check (secondary in ('R', 'J', 'V', 'B')),
  created_at timestamptz not null default now(),
  check (pct_r + pct_j + pct_v + pct_b = 100)
);

create index if not exists idx_disc_results_candidate_history
  on public.disc_results(candidate_id, created_at desc);

create table if not exists public.candidate_videos (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.candidats(id) on delete cascade,
  storage_path text not null,
  thumbnail_path text,
  duration_s numeric(5,1) not null check (duration_s >= 10 and duration_s <= 60),
  visibility text not null default 'after_match' check (visibility in ('all', 'after_match')),
  consent_at timestamptz not null,
  status text not null default 'active' check (status in ('active', 'reported', 'removed')),
  created_at timestamptz not null default now()
);

-- Une seule vidéo en ligne (ou en attente de vérification) par candidat.
create unique index if not exists uq_candidate_videos_current
  on public.candidate_videos(candidate_id) where status <> 'removed';

create table if not exists public.video_reports (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.candidate_videos(id) on delete cascade,
  recruiter_id uuid references public.recruteurs(id) on delete set null,
  reason text not null default '' check (char_length(reason) <= 500),
  created_at timestamptz not null default now(),
  handled_at timestamptz
);

create unique index if not exists uq_video_reports_recruiter
  on public.video_reports(video_id, recruiter_id);
create index if not exists idx_video_reports_pending
  on public.video_reports(created_at) where handled_at is null;

alter table public.disc_results enable row level security;
alter table public.candidate_videos enable row level security;
alter table public.video_reports enable row level security;

revoke all on public.disc_results from anon, authenticated;
revoke all on public.candidate_videos from anon, authenticated;
revoke all on public.video_reports from anon, authenticated;

notify pgrst, 'reload schema';
