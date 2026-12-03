-- ════════════════════════════════════════════════════════════════════════════
-- 택시 인수인계 2단계 — 기사 앱 제출 RPC (taxi_handover.sql 실행 후, 재실행 안전)
--   기사 앱(wms-nextjs2) POST /api/handovers 가 검증·서명 업로드를 마친 뒤 호출.
--   한 트랜잭션: taxi_handovers + (전달) taxi_deliveries(handover_id 연결) + 소모품 원장 차감
--   client_id 가 이미 있으면 아무것도 쓰지 않고 기존 id 반환 (재전송 = 1건)
-- ════════════════════════════════════════════════════════════════════════════
create or replace function taxi_submit_handover(p jsonb) returns jsonb
language plpgsql as $$
declare
  v_id   uuid;
  v_kind text := p->>'kind';
begin
  insert into taxi_handovers (
    client_id, kind, driver_id, driver_name, dealer_id, dealer_name, course_code,
    signed_at, handover_date, terminals, materials, replacements, notes,
    dealer_signer_name, dealer_sig_path, driver_signer_name, driver_sig_path,
    status, review_note
  ) values (
    (p->>'client_id')::uuid, v_kind, (p->>'driver_id')::uuid, p->>'driver_name',
    nullif(p->>'dealer_id', '')::uuid, p->>'dealer_name', p->>'course_code',
    (p->>'signed_at')::timestamptz, (p->>'handover_date')::date,
    coalesce(p->'terminals', '[]'), coalesce(p->'materials', '[]'), coalesce(p->'replacements', '[]'),
    p->>'notes',
    p->>'dealer_signer_name', p->>'dealer_sig_path', p->>'driver_signer_name', p->>'driver_sig_path',
    coalesce(p->>'status', 'ok'), p->>'review_note'
  )
  on conflict (client_id) do nothing
  returning id into v_id;

  if v_id is null then  -- 이미 저장된 건(재전송)
    select id into v_id from taxi_handovers where client_id = (p->>'client_id')::uuid;
    return jsonb_build_object('id', v_id, 'created', false);
  end if;

  if v_kind = 'delivery' then
    -- 보유 확인된 단말기만 배송 처리 (conflict=true 는 관리자 확인 대기)
    insert into taxi_deliveries (delivery_id, trcn_id, device_type, driver_name, dealer_name,
                                 delivery_date, delivered_by, delivered_at, notes, handover_id)
    select v_id, t->>'trcn_id', t->>'device_type', p->>'driver_name', p->>'dealer_name',
           (p->>'handover_date')::date, null, (p->>'delivered_at')::timestamptz, '기사앱 전달', v_id
      from jsonb_array_elements(coalesce(p->'terminals', '[]')) t
     where coalesce((t->>'conflict')::boolean, false) = false;

    -- 소모품: 기사 보유 원장에서 차감 (창고는 배정 때 이미 차감됨)
    insert into taxi_driver_materials (driver_id, warehouse_id, item_name, qty, handover_id, memo)
    select (p->>'driver_id')::uuid, nullif(m->>'warehouse_id', '')::bigint, m->>'item',
           -((m->>'qty')::int), v_id, '대리점 전달: ' || (p->>'dealer_name')
      from jsonb_array_elements(coalesce(p->'materials', '[]')) m
     where coalesce((m->>'ledger')::boolean, false) and (m->>'qty')::int > 0;
  end if;

  return jsonb_build_object('id', v_id, 'created', true);
end $$;

revoke execute on function taxi_submit_handover(jsonb) from public, anon, authenticated;
grant  execute on function taxi_submit_handover(jsonb) to service_role;
