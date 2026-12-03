-- ════════════════════════════════════════════════════════════════════════════
-- 택시 단말기 배송기사 인수인계 — 스키마 (1단계)
--   실행: Supabase 대시보드 → SQL Editor 에 전체 붙여넣고 Run (재실행 안전).
--   계획서: wms-nextjs2/docs/PLAN_택시_인수인계_PWA.md 3장
--
--   ※ 신규 테이블은 RLS ON + 정책 없음 → anon 키로는 읽기/쓰기 불가.
--     앱(wms-nextjs / wms-nextjs2)은 서버에서 service_role 키로만 접근한다.
--   ※ 기존 테이블 변경은 taxi_deliveries.handover_id (nullable) 1개뿐.
-- ════════════════════════════════════════════════════════════════════════════
begin;

-- ── 기사 ────────────────────────────────────────────────────────────────────
create table if not exists taxi_drivers (
  id               uuid primary key default gen_random_uuid(),
  name             text not null unique,      -- '조기사' = taxi_movements.driver_name 과 같은 값(텍스트로 연결)
  full_name        text not null default '',  -- '조공희' → 확인서 인계자 표기
  phone            text,
  pin_hash         text,                      -- bcrypt(4자리). null 이면 기사 앱 로그인 불가
  pin_version      int  not null default 1,   -- PIN 재설정 시 +1 → 기존 기기 쿠키 무효
  pin_fail_count   int  not null default 0,
  pin_locked_until timestamptz,               -- 5회 실패 → 15분 잠금
  sig_path         text,                      -- 기사 본인 서명(1회 등록) storage key
  is_active        boolean not null default true,
  sort_order       int  not null default 100,
  created_at       timestamptz not null default now()
);

-- ── 대리점 ──────────────────────────────────────────────────────────────────
create table if not exists taxi_dealers (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique,           -- 표준명(AS 지정점 연락처 기준)
  aliases      text[] not null default '{}',   -- 코스 엑셀·기존 dealer_name 표기
  region       text,
  address      text,
  office_phone text,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);

-- ── 코스(조): 기사별 A/B/C ──────────────────────────────────────────────────
create table if not exists taxi_courses (
  id        uuid primary key default gen_random_uuid(),
  driver_id uuid not null references taxi_drivers(id) on delete cascade,
  code      text not null check (code in ('A','B','C')),
  label     text not null default '',          -- '1서울' '2강남' '3한양'
  unique (driver_id, code)
);
create table if not exists taxi_course_dealers (
  course_id  uuid not null references taxi_courses(id) on delete cascade,
  dealer_id  uuid not null references taxi_dealers(id),
  sort_order int  not null default 0,          -- 방문 순서
  std_t600   int, std_t300 int, std_modem int, -- 자재물류현황 '재고' 기준수량
  primary key (course_id, dealer_id)
);

-- ── 인수인계(현장 서명 1건 = 확인서 1장) — 기사 앱(2단계)이 기록 ─────────────
create table if not exists taxi_handovers (
  id                 uuid primary key default gen_random_uuid(),
  client_id          uuid not null unique,     -- 폰에서 생성 → 재전송해도 1건
  kind               text not null check (kind in ('delivery','pickup')),
  driver_id          uuid not null references taxi_drivers(id),
  driver_name        text not null,
  dealer_id          uuid references taxi_dealers(id),
  dealer_name        text not null,            -- 스냅샷
  course_code        text,
  signed_at          timestamptz not null,     -- 폰에서 서명한 시각
  handover_date      date not null,            -- signed_at 의 KST 날짜
  terminals          jsonb not null default '[]',  -- [{trcn_id, device_type, reason?, conflict?}]
  materials          jsonb not null default '[]',  -- [{item, qty, serials?, new_reused?}]
  replacements       jsonb not null default '[]',  -- 대폐차 [{serial, car_no}]
  notes              text,
  dealer_signer_name text not null,
  dealer_sig_path    text not null,
  driver_signer_name text not null,
  driver_sig_path    text,
  status             text not null default 'ok' check (status in ('ok','needs_review','void')),
  review_note        text,
  intake_done_at     timestamptz,
  intake_by          uuid,
  voided_at          timestamptz,
  voided_by          uuid,
  void_reason        text,
  created_at         timestamptz not null default now()
);
create index if not exists taxi_handovers_date_idx   on taxi_handovers (handover_date desc);
create index if not exists taxi_handovers_dealer_idx on taxi_handovers (dealer_id, handover_date desc);
create index if not exists taxi_handovers_driver_idx on taxi_handovers (driver_id, handover_date desc);

-- 기존 테이블: nullable 컬럼 1개 추가 (서명된 배송 ↔ 인수인계 연결)
alter table taxi_deliveries add column if not exists handover_id uuid references taxi_handovers(id);
create index if not exists taxi_deliveries_handover_idx on taxi_deliveries (handover_id);

-- ── 소모품 기사 보유 원장 (+배정 / -전달·반납) ──────────────────────────────
create table if not exists taxi_driver_materials (
  id           bigint generated always as identity primary key,
  driver_id    uuid not null references taxi_drivers(id),
  warehouse_id bigint references warehouse(id) on delete set null,
  item_name    text not null,
  qty          int  not null check (qty <> 0),
  handover_id  uuid references taxi_handovers(id),
  memo         text,
  created_by   uuid,
  created_at   timestamptz not null default now()
);
create index if not exists taxi_driver_materials_driver_idx on taxi_driver_materials (driver_id);

-- ── 기사 이름 변경: 기존 기록의 driver_name 텍스트까지 한 트랜잭션으로 ─────────
create or replace function taxi_rename_driver(p_id uuid, p_new text) returns void
language plpgsql as $$
declare v_old text;
begin
  p_new := btrim(p_new);
  if p_new = '' then raise exception '이름이 비었습니다'; end if;
  select name into v_old from taxi_drivers where id = p_id for update;
  if v_old is null then raise exception '기사를 찾을 수 없습니다'; end if;
  if v_old = p_new then return; end if;
  update taxi_drivers    set name = p_new        where id = p_id;
  update taxi_movements  set driver_name = p_new where driver_name = v_old;
  update taxi_deliveries set driver_name = p_new where driver_name = v_old;
  update taxi_handovers  set driver_name = p_new where driver_name = v_old;
end $$;
-- Supabase 는 함수 실행 권한을 anon 에 기본 부여 → 반드시 회수 (service_role 만)
revoke execute on function taxi_rename_driver(uuid, text) from public, anon, authenticated;
grant  execute on function taxi_rename_driver(uuid, text) to service_role;

-- ── RLS: 정책 없이 켜기 = anon/authenticated 차단, service_role 만 통과 ─────────
alter table taxi_drivers          enable row level security;
alter table taxi_dealers          enable row level security;
alter table taxi_courses          enable row level security;
alter table taxi_course_dealers   enable row level security;
alter table taxi_handovers        enable row level security;
alter table taxi_driver_materials enable row level security;

commit;
