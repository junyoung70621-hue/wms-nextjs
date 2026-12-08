import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { boxActor } from '@/lib/qrSession'
import { applyStockDelta } from '@/lib/stock'

const isLevel = (s: string | null) => !!s && Number.isInteger(Number(s)) && Number(s) >= 1

// GET ?rack=&shelf=&box= : 자재센터 박스 내용물 (PIN 세션 또는 자재센터 로그인)
export async function GET(request: Request) {
  const actor = await boxActor()
  if (!actor) return NextResponse.json({ error: 'PIN 필요' }, { status: 401 })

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
  return NextResponse.json({ actor: actor.name, viaLogin: !!actor.viaLogin, items })
}

// PATCH {id, delta}: 수량 증감 / {id, info}: 품명·ERP·분류 수정 (자재센터·단말기 외 자재만)
export async function PATCH(request: Request) {
  const actor = await boxActor()
  if (!actor) return NextResponse.json({ error: 'PIN 필요' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const { id, delta, info } = body
  if (!Number.isInteger(id)) return NextResponse.json({ error: '자재 오류' }, { status: 400 })

  const { data: item } = await supabase.from('warehouse').select('location, category_mid, quantity').eq('id', id).single()
  if (!item || item.location !== '자재센터') return NextResponse.json({ error: '자재센터 자재가 아닙니다' }, { status: 403 })
  if (item.category_mid === '단말기') return NextResponse.json({ error: '단말기는 IH 단위로 관리합니다 (로그인 후 자재창고 지도)' }, { status: 403 })

  // 정보 수정 {id, info:{item_name, erp_code, category_mid}} — 품명·ERP·분류만. 위치(렉·선반·박스)는 못 바꿈
  if (info) {
    const t = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 200) : '')
    const item_name = t(info.item_name)
    if (!item_name) return NextResponse.json({ error: '품명을 입력해 주세요' }, { status: 400 })
    const category_mid = t(info.category_mid) || null
    if (category_mid === '단말기') return NextResponse.json({ error: '단말기 분류는 로그인 후 자재창고 지도에서 바꿔 주세요' }, { status: 400 })
    const { error } = await supabase.from('warehouse').update({
      item_name, erp_code: t(info.erp_code) || null, category_mid,
      last_modified_by: actor.id, last_modified_at: new Date().toISOString(),
    }).eq('id', id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    await supabase.from('history').insert({
      actor_id: actor.id, item_id: id, action_type: 'edit', quantity: item.quantity, reason: 'QR 정보 수정',
      snapshot_qty_before: item.quantity, snapshot_qty_after: item.quantity,
    })
    return NextResponse.json({ ok: true })
  }

  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000) {
    return NextResponse.json({ error: '수량 오류' }, { status: 400 })
  }

  const r = await applyStockDelta(id, delta, actor.id, delta < 0 ? 'QR 사용' : 'QR 입고')
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 })
  return NextResponse.json({ ok: true, quantity: r.after })
}
