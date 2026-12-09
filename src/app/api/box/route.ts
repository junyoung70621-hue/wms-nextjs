import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { boxActor, QR_PIN_REQUIRED } from '@/lib/qrSession'
import { applyStockDelta } from '@/lib/stock'
import { readMarks, updateMarks } from '@/lib/statusCardMarks'

const HUB = '자재센터'

const isLevel = (s: string | null) => !!s && Number.isInteger(Number(s)) && Number(s) >= 1

// GET ?rack=&shelf=&box= : 자재센터 박스 내용물 (PIN 세션 또는 자재센터 로그인)
export async function GET(request: Request) {
  const actor = await boxActor()
  if (!actor) return NextResponse.json({ error: '작업자 선택 필요', pin: QR_PIN_REQUIRED }, { status: 401 })

  const sp = new URL(request.url).searchParams
  const rack = sp.get('rack'), shelf = sp.get('shelf'), box = sp.get('box')
  if (!rack || !box) return NextResponse.json({ error: '박스 위치 누락' }, { status: 400 })

  const { data, error } = await supabase.from('warehouse')
    .select('id, item_name, quantity, shelf, category_mid, erp_code')
    .eq('location', '자재센터').eq('rack_no', rack).eq('box_no', box)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // 선반 규칙은 자재창고지도와 동일: 숫자 선반은 값 일치, 미지정은 숫자 아닌 선반
  const items = (data ?? [])
    .filter(i => shelf ? Number(i.shelf) === Number(shelf) : !isLevel(i.shelf))
    .sort((a, b) => a.item_name.localeCompare(b.item_name, 'ko', { numeric: true }))
  // 현황표 다시 뽑기 표시 (note = 표시됨, 값은 메모)
  const marks = await readMarks(HUB).catch(() => ({} as Record<string, string>))
  return NextResponse.json({
    actor: actor.name, viaLogin: !!actor.viaLogin,
    items: items.map(i => ({ ...i, note: marks[i.id] ?? null })),
  })
}

// PATCH {id, delta}: 수량 증감 / {id, info}: 품명·ERP·분류 수정 / {id, mark, note?}: 현황표 다시 뽑기 표시 (자재센터·단말기 외 자재만)
export async function PATCH(request: Request) {
  const actor = await boxActor()
  if (!actor) return NextResponse.json({ error: 'PIN 필요' }, { status: 401 })

  const body = (await request.json().catch(() => null)) ?? {}
  const { id, delta, info } = body
  if (!Number.isInteger(id)) return NextResponse.json({ error: '자재 오류' }, { status: 400 })

  const { data: item, error: e0 } = await supabase.from('warehouse')
    .select('location, category_mid, quantity, item_name, erp_code').eq('id', id).maybeSingle()
  if (e0) return NextResponse.json({ error: '불러오기 실패 — 잠시 후 다시 시도해 주세요' }, { status: 500 })
  if (!item || item.location !== '자재센터') return NextResponse.json({ error: '자재센터 자재가 아닙니다' }, { status: 403 })

  // 표시 {id, mark: true, note} 켜기(메모 저장) / {id, mark: false} 끄기 — 현황표 카드만이라 단말기도 가능
  if (typeof body.mark === 'boolean') {
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : ''
    try {
      await updateMarks(HUB, actor.name, m => { if (body.mark) m[id] = note; else delete m[id] })
    } catch { return NextResponse.json({ error: '표시 저장 실패 — 잠시 후 다시 시도해 주세요' }, { status: 500 }) }
    return NextResponse.json({ ok: true })
  }

  if (item.category_mid === '단말기') return NextResponse.json({ error: '단말기는 IH 단위로 관리합니다 (로그인 후 자재창고 지도)' }, { status: 403 })

  // 정보 수정 {id, info:{item_name?, erp_code?, category_mid?}} — 품명·ERP·분류만, 보낸 칸만. 위치(렉·선반·박스)는 못 바꿈
  if (info && typeof info === 'object') {
    const t = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
    const next = {
      item_name: 'item_name' in info ? t(info.item_name) : item.item_name,
      erp_code: 'erp_code' in info ? t(info.erp_code) || null : item.erp_code,
      category_mid: 'category_mid' in info ? t(info.category_mid) || null : item.category_mid,
    }
    if (!next.item_name) return NextResponse.json({ error: '품명을 입력해 주세요' }, { status: 400 })
    if (Object.values(next).some(v => (v ?? '').length > 200)) return NextResponse.json({ error: '200자 이하로 입력해 주세요' }, { status: 400 })
    if (next.category_mid === '단말기') return NextResponse.json({ error: '단말기 분류는 로그인 후 자재창고 지도에서 바꿔 주세요' }, { status: 400 })

    const label = { item_name: '품명', erp_code: 'ERP', category_mid: '분류' } as const
    const changes = (Object.keys(next) as (keyof typeof next)[])
      .filter(k => (next[k] ?? '') !== (item[k] ?? ''))
      .map(k => `${label[k]} ${item[k] ?? '-'}→${next[k] ?? '-'}`)
    if (!changes.length) return NextResponse.json({ ok: true })

    // 자재요청 승인은 품명으로 박스를 찾음 → 대기·보류 중 요청에 걸린 품명은 바꾸면 승인 때 못 찾는다
    if (next.item_name !== item.item_name) {
      // jsonb @> 는 JSON 문자열로 넘겨야 함 (배열 그대로면 PG 배열 리터럴로 직렬화돼 오류)
      const { count, error: e2 } = await supabase.from('material_requests').select('id', { count: 'exact', head: true })
        .in('status', ['pending', 'on_hold']).contains('items', JSON.stringify([{ item_name: item.item_name }]))
      if (e2) return NextResponse.json({ error: '자재요청 확인 실패 — 잠시 후 다시 시도해 주세요' }, { status: 500 })
      if (count) return NextResponse.json({ error: `처리 대기 중인 자재요청 ${count}건에 이 품명이 있어 지금은 품명을 바꿀 수 없습니다` }, { status: 409 })
    }

    const { error } = await supabase.from('warehouse').update({
      ...next, last_modified_by: actor.id, last_modified_at: new Date().toISOString(),
    }).eq('id', id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    const qty = item.quantity ?? 0
    const { error: e1 } = await supabase.from('history').insert({
      actor_id: actor.id, item_id: id, action_type: 'edit', quantity: qty,
      reason: `QR 정보 수정: ${changes.join(', ')}`.slice(0, 500),
      snapshot_qty_before: qty, snapshot_qty_after: qty,
    })
    if (e1) console.error('QR 정보 수정 이력 기록 실패', id, e1.message)
    return NextResponse.json({ ok: true })
  }

  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000) {
    return NextResponse.json({ error: '수량 오류' }, { status: 400 })
  }

  const r = await applyStockDelta(id, delta, actor.id, delta < 0 ? 'QR 사용' : 'QR 입고')
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 })
  return NextResponse.json({ ok: true, quantity: r.after })
}
