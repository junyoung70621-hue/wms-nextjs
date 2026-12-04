import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { applyStockDelta } from '@/lib/stock'
import { fieldByToken, vehicleAdjust, isMissingTable, DB_SETUP_MSG, type FieldQr } from '@/lib/field'

type Ctx = { params: Promise<{ token: string }> }

// 현장 QR 화면 데이터 (로그인 없음 — QR 토큰이 열쇠)
// 센터 QR: 직원 목록 + 센터 창고 품목(가용 = 창고 수량 − 차량 보관 합계) + ?staff= 의 차량 수량
// 차량 QR: 그 직원 차량 재고
export async function GET(request: Request, { params }: Ctx) {
  const qr = await fieldByToken((await params).token).catch(() => null)
  if (!qr) return NextResponse.json({ error: 'QR이 없거나 사용 중지되었습니다' }, { status: 404 })

  if (qr.kind === 'staff') {
    const { data, error } = await supabase.from('vehicle_stock')
      .select('item_id, quantity, warehouse(item_name)').eq('staff_id', qr.id).gt('quantity', 0)
    if (error) return NextResponse.json({ error: isMissingTable(error) ? DB_SETUP_MSG : error.message }, { status: 500 })
    const items = (data ?? []).map(r => ({
      id: r.item_id as number,
      item_name: (r.warehouse as unknown as { item_name: string } | null)?.item_name ?? '(삭제된 자재)',
      quantity: r.quantity as number,
    })).sort((a, b) => a.item_name.localeCompare(b.item_name, 'ko', { numeric: true }))
    return NextResponse.json({ kind: 'staff', center: qr.center, name: qr.name, items })
  }

  const staffParam = Number(new URL(request.url).searchParams.get('staff')) || null
  const [{ data: staff, error: sErr }, { data: wh, error: wErr }] = await Promise.all([
    supabase.from('field_qr').select('id, name').eq('kind', 'staff').eq('center', qr.center).eq('active', true).order('name'),
    supabase.from('warehouse').select('id, item_name, quantity, category_mid').eq('location', qr.center).order('item_name'),
  ])
  if (sErr || wErr) return NextResponse.json({ error: isMissingTable(sErr) ? DB_SETUP_MSG : (sErr ?? wErr)!.message }, { status: 500 })

  const ids = (wh ?? []).map(i => i.id)
  const { data: vs } = ids.length
    ? await supabase.from('vehicle_stock').select('staff_id, item_id, quantity').in('item_id', ids)
    : { data: [] }
  const held = new Map<number, number>(), mine = new Map<number, number>()
  for (const v of vs ?? []) {
    held.set(v.item_id, (held.get(v.item_id) ?? 0) + v.quantity)
    if (v.staff_id === staffParam) mine.set(v.item_id, v.quantity)
  }
  const items = (wh ?? []).map(i => ({
    id: i.id, item_name: i.item_name, quantity: i.quantity ?? 0,
    available: Math.max(0, (i.quantity ?? 0) - (held.get(i.id) ?? 0)),
    mine: mine.get(i.id) ?? 0,
  }))
  return NextResponse.json({ kind: 'center', center: qr.center, staff: staff ?? [], items })
}

// POST {action, item_id, quantity, staff_id?}
//  센터 QR: load(창고→내 차량, 센터 재고 불변) / return(차량→창고)
//  차량 QR: use(A/S 사용 — 차량 −n, 센터 재고 −n + 사용내역 out)
export async function POST(request: Request, { params }: Ctx) {
  const qr = await fieldByToken((await params).token).catch(() => null)
  if (!qr) return NextResponse.json({ error: 'QR이 없거나 사용 중지되었습니다' }, { status: 404 })

  const { action, item_id, quantity, staff_id } = await request.json().catch(() => ({}))
  if (!Number.isInteger(item_id) || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
    return NextResponse.json({ error: '수량 오류' }, { status: 400 })
  }

  const { data: item } = await supabase.from('warehouse').select('id, item_name, quantity, location').eq('id', item_id).single()
  if (!item || item.location !== qr.center) return NextResponse.json({ error: `${qr.center} 자재가 아닙니다` }, { status: 403 })

  // 작업 대상 직원: 차량 QR은 본인, 센터 QR은 선택한 같은 센터 직원
  let staff: FieldQr | null = qr.kind === 'staff' ? qr : null
  if (qr.kind === 'center') {
    const { data } = await supabase.from('field_qr').select('*')
      .eq('id', Number(staff_id) || 0).eq('kind', 'staff').eq('center', qr.center).eq('active', true).maybeSingle()
    staff = data as FieldQr | null
    if (!staff) return NextResponse.json({ error: '직원을 선택해 주세요' }, { status: 400 })
  }
  if (!staff) return NextResponse.json({ error: '잘못된 요청' }, { status: 400 })

  const allowed = qr.kind === 'center' ? ['load', 'return'] : ['use']
  if (!allowed.includes(action)) return NextResponse.json({ error: '이 QR에서 할 수 없는 작업입니다' }, { status: 400 })

  try {
    let after: number | null
    if (action === 'load') {
      // ponytail: 가용 체크와 적재 사이 경합 허용(동시 적재 드묾). 엄격히 하려면 vehicle_adjust 안에서 체크
      const { data: vs } = await supabase.from('vehicle_stock').select('quantity').eq('item_id', item.id)
      const held = (vs ?? []).reduce((s, v) => s + v.quantity, 0)
      const available = (item.quantity ?? 0) - held
      if (quantity > available) return NextResponse.json({ error: `창고 가용 수량 부족 (가용 ${Math.max(0, available)}개)` }, { status: 409 })
      after = await vehicleAdjust(staff.id, item.id, quantity)
    } else {
      after = await vehicleAdjust(staff.id, item.id, -quantity)
      if (after === null) return NextResponse.json({ error: '차량 재고가 부족합니다' }, { status: 409 })
      if (action === 'use') {
        const r = await applyStockDelta(item.id, -quantity, null, `A/S 사용 · ${staff.name}`)
        if (!r.ok) {
          await vehicleAdjust(staff.id, item.id, quantity) // 센터 차감 실패 → 차량 원복
          return NextResponse.json({ error: `센터 재고 차감 실패: ${r.error}` }, { status: 409 })
        }
      }
    }

    await supabase.from('vehicle_stock_log').insert({
      staff_id: staff.id, staff_name: staff.name, center: qr.center,
      item_id: item.id, item_name: item.item_name, action, quantity,
    })
    return NextResponse.json({ ok: true, vehicle: after })
  } catch (e) {
    const err = e as { code?: string; message?: string }
    return NextResponse.json({ error: isMissingTable(err) ? DB_SETUP_MSG : err.message ?? '처리 실패' }, { status: 500 })
  }
}
