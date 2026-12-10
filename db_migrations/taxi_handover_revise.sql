-- ════════════════════════════════════════════════════════════════════════════
-- 택시 인수인계 — 기사 앱 '고치기 / 되돌리기' (taxi_handover_rpc.sql 실행 후, 재실행 안전)
--   기사가 오늘 기록의 대리점·소모품 수량을 고침 → 고치기 전 값은 taxi_handover_revisions 에 보관
--   되돌리기 = 마지막 정정의 before 로 다시 씀 (undone_at 표시). 여러 번 고쳤으면 하나씩 거꾸로
--   한 트랜잭션: 인수인계 + (전달) 배송 대리점명 + 소모품 원장 차이만큼 추가(원장은 지우지 않음)
-- ════════════════════════════════════════════════════════════════════════════
create table if not exists taxi_handover_revisions (
  id          bigint generated always as identity primary key,
  handover_id uuid not null references taxi_handovers(id),
  driver_id   uuid not null references taxi_drivers(id),
  before      jsonb not null,   -- { dealer_id, dealer_name, materials }
  after       jsonb not null,
  created_at  timestamptz not null default now(),
  undone_at   timestamptz
);
create index if not exists taxi_handover_revisions_handover_idx on taxi_handover_revisions (handover_id);
alter table taxi_handover_revisions enable row level security;

-- p: { id, driver_id, dealer_id, dealer_name, materials, review_note, memo, undo_of? }
create or replace function taxi_revise_handover(p jsonb) returns void
language plpgsql as $$
declare
  r    taxi_handovers%rowtype;
  v_id uuid := (p->>'id')::uuid;
begin
  select * into r from taxi_handovers
   where id = v_id and driver_id = (p->>'driver_id')::uuid and status <> 'void' for update;
  if not found then raise exception '기록을 찾을 수 없어요'; end if;

  if p->>'undo_of' is not null then
    update taxi_handover_revisions set undone_at = now()
     where id = (p->>'undo_of')::bigint and handover_id = v_id and undone_at is null;
    if not found then raise exception '이미 되돌린 정정이에요'; end if;
  else
    insert into taxi_handover_revisions (handover_id, driver_id, before, after) values (v_id, r.driver_id,
      jsonb_build_object('dealer_id', r.dealer_id, 'dealer_name', r.dealer_name, 'materials', r.materials),
      jsonb_build_object('dealer_id', p->'dealer_id', 'dealer_name', p->'dealer_name', 'materials', p->'materials'));
  end if;

  update taxi_handovers
     set dealer_id = nullif(p->>'dealer_id', '')::uuid, dealer_name = p->>'dealer_name',
         materials = coalesce(p->'materials', '[]'), status = 'needs_review', review_note = p->>'review_note'
   where id = v_id;

  if r.kind = 'delivery' then
    update taxi_deliveries set dealer_name = p->>'dealer_name' where handover_id = v_id;
    -- 원장: 이 건의 차감 합계가 새 수량(-qty)과 같아지도록 차이만 한 줄씩
    insert into taxi_driver_materials (driver_id, warehouse_id, item_name, qty, handover_id, memo)
    select r.driver_id, coalesce(t.wh, c.wh), coalesce(t.item, c.item), coalesce(t.q, 0) - coalesce(c.q, 0), v_id, p->>'memo'
      from (select m->>'item' item, max(nullif(m->>'warehouse_id', '')::bigint) wh, -sum((m->>'qty')::int) q
              from jsonb_array_elements(coalesce(p->'materials', '[]')) m
             where coalesce((m->>'ledger')::boolean, false) group by 1) t
      full join (select item_name item, max(warehouse_id) wh, sum(qty) q
                   from taxi_driver_materials where handover_id = v_id group by 1) c on t.item = c.item
     where coalesce(t.q, 0) <> coalesce(c.q, 0);
  end if;
end $$;

revoke execute on function taxi_revise_handover(jsonb) from public, anon, authenticated;
grant  execute on function taxi_revise_handover(jsonb) to service_role;
