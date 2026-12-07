-- 화면에서 바꾸는 설정값 (키 → JSON). 재실행 안전
--   taxi_day_close: { "to": ["메일주소", ...] }  택시 업무마감 메일 받는 사람
-- 서버(service_role)만 읽고 씀: RLS 켜고 정책 없음 → anon/authenticated 는 접근 불가
create table if not exists public.app_settings (
  key        text primary key,
  value      jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
