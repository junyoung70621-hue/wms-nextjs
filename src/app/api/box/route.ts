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
    .select('id, item_name, quantity, shelf, category_mid')
    .eq('location', '자재센터').eq('rack_no', rack).eq('box_no', box)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // 선반 규칙은 자재창고지도와 동일: 숫자 선반은 값 일치, 미지정은 숫자 아닌 선반
  const items = (data ?? [])
    .filter(i => shelf ? Number(i.shelf) === Number(shelf) : !isLevel(i.shelf))
    .sort((a, b) => a.item_name.localeCompare(b.item_name, 'ko', { numeric: true }))
  return NextResponse.json({ actor: actor.name, viaLogin: !!actor.viaLogin, items })
}

// PATCH {id, delta}: 수량 증감 (자재센터·단말기 외 자재만)
export async function PATCH(request: Request) {
  const actor = await boxActor()
  if (!actor) return NextResponse.json({ error: 'PIN 필요' }, { status: 401 })

  const { id, delta } = await request.json().catch(() => ({}))
  if (!Number.isInteger(id) || !Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000) {
    return NextResponse.json({ error: '수량 오류' }, { status: 400 })
  }

  const { data: item } = await supabase.from('warehouse').select('location, category_mid').eq('id', id).single()
  if (!item || item.location !== '자재센터') return NextResponse.json({ error: '자재센터 자재가 아닙니다' }, { status: 403 })
  if (item.category_mid === '단말기') return NextResponse.json({ error: '단말기는 IH 단위로 관리합니다 (로그인 후 자재창고 지도)' }, { status: 403 })

  const r = await applyStockDelta(id, delta, actor.id, delta < 0 ? 'QR 사용' : 'QR 입고')
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 })
  return NextResponse.json({ ok: true, quantity: r.after })
}
