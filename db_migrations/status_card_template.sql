-- 자재창고 현황표 카드: 센터별 양식(제목·항목명·QR 표시) 저장
create table if not exists public.status_card_template (
  center     text primary key,
  settings   jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.status_card_template disable row level security;
