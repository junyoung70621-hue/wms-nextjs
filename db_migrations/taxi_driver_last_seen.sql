-- 기사 앱 마지막 접속 시각 (기사 앱 /api/me 가 앱 열 때마다 기록, 관리자 「기사·대리점」 탭에 표시). 재실행 안전
alter table public.taxi_drivers add column if not exists last_seen_at timestamptz;
