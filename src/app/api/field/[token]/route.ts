import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { applyStockDelta } from '@/lib/stock'
import { fieldByToken, vehicleAdjust, isMissingTable, DB_SETUP_MSG, type FieldQr } from '@/lib/field'

type Ctx = { params: Promise<{ token: string }> }
type Transfer = { id: number; from_staff: number; to_staff: number; item_id: number; item_name: string | null; quantity: number; status: string }

const fail = (e: { code?: string; message?: string } | null, status = 500) =>
  NextResponse.json({ error: isMissingTable(e) ? DB_SETUP_MSG : e?.message ?? '처리 실패' }, { status })

// 현장 QR 화면 데이터 (로그인 없음 — QR 토큰이 열쇠)
// 센터 QR: 직원 목록 + 센터 창고 품목(가용 = 창고 수량 − 차량 보관 합계) + ?staff= 의 차량 수량
// 차량 QR: 그 직원 차량 재고 + 같은 센터 직원 + 넘기기 대기(받을 것 / 보낸 것)
export async function GET(request: Request, { params }: Ctx) {
  const qr = await fieldByToken((await params).token).catch(() => null)
  if (!qr) return NextResponse.json({ error: 'QR이 없거나 사용 중지되었습니다' }, { status: 404 })

  if (qr.kind === 'staff') {
    const [{ data, error }, { data: peers }, tr] = await Promise.all([
      supabase.from('vehicle_stock').select('item_id, quantity, warehouse(item_name)').eq('staff_id', qr.id).gt('quantity', 0),
      supabase.from('field_qr').select('id, name').eq('kind', 'staff').eq('center', qr.center).eq('active', true).neq('id', qr.id).order('name'),
      supabase.from('vehicle_transfer').select('*').eq('status', 'pending').or(`to_staff.eq.${qr.id},from_staff.eq.${qr.id}`).order('created_at'),
    ])
    if (error) return fail(error)
    const items = (data ?? []).map(r => ({
      id: r.item_id as number,
      item_name: (r.warehouse as unknown as { item_name: string } | null)?.item_name ?? '(삭제된 자재)',
      quantity: r.quantity as number,
    })).sort((a, b) => a.item_name.localeCompare(b.item_name, 'ko', { numeric: true }))
    // 넘기기 테이블 미생성이면 대기 목록만 비움 (사용·반납은 계속 동작)
    const pending = (tr.error ? [] : tr.data ?? []) as Transfer[]
    const nameOf = new Map<number, string>((peers ?? []).map(p => [p.id, p.name]))
    const view = (t: Transfer, other: number) => ({ id: t.id, item_name: t.item_name, quantity: t.quantity, peer: nameOf.get(other) ?? '(직원)' })
    return NextResponse.json({
      kind: 'staff', center: qr.center, name: qr.name, peers: peers ?? [], items,
      incoming: pending.filter(t => t.to_staff === qr.id).map(t => view(t, t.from_staff)),
      outgoing: pending.filter(t => t.from_staff === qr.id).map(t => view(t, t.to_staff)),
    })
  }

  const staffParam = Number(new URL(request.url).searchParams.get('staff')) || null
  const [{ data: staff, error: sErr }, { data: wh, error: wErr }] = await Promise.all([
    supabase.from('field_qr').select('id, name').eq('kind', 'staff').eq('center', qr.center).eq('active', true).order('name'),
    supabase.from('warehouse').select('id, item_name, quantity, category_mid').eq('location', qr.center).order('item_name'),
  ])
  if (sErr || wErr) return fail(sErr ?? wErr)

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

async function log(rows: object | object[]) {
  await supabase.from('vehicle_stock_log').insert(rows) // 이력 실패해도 재고 처리는 유지
}

// 넘기기 처리 (차량 QR): approve/reject = 받는 직원, cancel = 보낸 직원
async function decide(qr: FieldQr, action: string, transferId: number) {
  const { data: t } = await supabase.from('vehicle_transfer').select('*').eq('id', transferId).eq('status', 'pending').maybeSingle()
  const tr = t as Transfer | null
  const mineToDecide = tr && (action === 'cancel' ? tr.from_staff === qr.id : tr.to_staff === qr.id)
  if (!tr || !mineToDecide) return NextResponse.json({ error: '이미 처리되었거나 없는 요청입니다' }, { status: 409 })

  const status = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'canceled'
  // 상태를 먼저 선점 (두 번 눌러도 한 번만 처리)
  const { data: claimed } = await supabase.from('vehicle_transfer').update({ status, decided_at: new Date().toISOString() })
    .eq('id', tr.id).eq('status', 'pending').select('id')
  if (!claimed?.length) return NextResponse.json({ error: '이미 처리된 요청입니다' }, { status: 409 })
  if (status !== 'approved') return NextResponse.json({ ok: true })

  const back = () => supabase.from('vehicle_transfer').update({ status: 'pending', decided_at: null }).eq('id', tr.id)
  try {
    const left = await vehicleAdjust(tr.from_staff, tr.item_id, -tr.quantity)
    if (left === null) {
      await supabase.from('vehicle_transfer').update({ status: 'canceled' }).eq('id', tr.id)
      return NextResponse.json({ error: '보낸 직원 차량에 수량이 부족해 취소되었습니다' }, { status: 409 })
    }
    try { await vehicleAdjust(tr.to_staff, tr.item_id, tr.quantity) } catch (e) {
      await vehicleAdjust(tr.from_staff, tr.item_id, tr.quantity) // 받는 쪽 실패 → 원복
      await back()
      throw e
    }
  } catch (e) { return fail(e as { message?: string }) }

  const { data: from } = await supabase.from('field_qr').select('name').eq('id', tr.from_staff).maybeSingle()
  const base = { center: qr.center, item_id: tr.item_id, item_name: tr.item_name, quantity: tr.quantity }
  await log([
    { ...base, staff_id: tr.from_staff, staff_name: from?.name, action: 'give', peer_name: qr.name },
    { ...base, staff_id: qr.id, staff_name: qr.name, action: 'receive', peer_name: from?.name },
  ])
  return NextResponse.json({ ok: true })
}

// POST {action, item_id, quantity, staff_id?, to_staff_id?, transfer_id?}
//  센터 QR: load(창고→내 차량, 센터 재고 불변) / return(차량→창고)
//  차량 QR: use(A/S 사용 — 차량 −n, 센터 재고 −n + 사용내역 out)
//          give(다른 직원에게 넘기기 요청 → 받는 직원이 승인해야 이동) / approve·reject·cancel(transfer_id)
export async function POST(request: Request, { params }: Ctx) {
  const qr = await fieldByToken((await params).token).catch(() => null)
  if (!qr) return NextResponse.json({ error: 'QR이 없거나 사용 중지되었습니다' }, { status: 404 })

  const { action, item_id, quantity, staff_id, to_staff_id, transfer_id } = await request.json().catch(() => ({}))
  const allowed = qr.kind === 'center' ? ['load', 'return'] : ['use', 'give', 'approve', 'reject', 'cancel']
  if (!allowed.includes(action)) return NextResponse.json({ error: '이 QR에서 할 수 없는 작업입니다' }, { status: 400 })
  if (['approve', 'reject', 'cancel'].includes(action)) return decide(qr, action, Number(transfer_id) || 0)

  if (!Number.isInteger(item_id) || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
    return NextResponse.json({ error: '수량 오류' }, { status: 400 })
  }
  const { data: item } = await supabase.from('warehouse').select('id, item_name, quantity, location').eq('id', item_id).single()
  if (!item || item.location !== qr.center) return NextResponse.json({ error: `${qr.center} 자재가 아닙니다` }, { status: 403 })

  // 작업 대상 직원: 차량 QR은 본인, 센터 QR은 선택한 같은 센터 직원
  const pickStaff = async (id: unknown) => {
    const { data } = await supabase.from('field_qr').select('*')
      .eq('id', Number(id) || 0).eq('kind', 'staff').eq('center', qr.center).eq('active', true).maybeSingle()
    return data as FieldQr | null
  }
  const staff = qr.kind === 'staff' ? qr : await pickStaff(staff_id)
  if (!staff) return NextResponse.json({ error: '직원을 선택해 주세요' }, { status: 400 })

  if (action === 'give') {
    const to = await pickStaff(to_staff_id)
    if (!to || to.id === staff.id) return NextResponse.json({ error: '넘겨줄 직원을 선택해 주세요' }, { status: 400 })
    const { data: v } = await supabase.from('vehicle_stock').select('quantity').eq('staff_id', staff.id).eq('item_id', item.id).maybeSingle()
    if ((v?.quantity ?? 0) < quantity) return NextResponse.json({ error: '차량 재고가 부족합니다' }, { status: 409 })
    const { error } = await supabase.from('vehicle_transfer').insert({
      center: qr.center, from_staff: staff.id, to_staff: to.id, item_id: item.id, item_name: item.item_name, quantity,
    })
    if (error) return isMissingTable(error)
      ? NextResponse.json({ error: 'DB 설정이 필요합니다 (db_migrations/field_vehicle_transfer.sql 실행)' }, { status: 500 })
      : fail(error)
    return NextResponse.json({ ok: true, pending: true })
  }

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
    await log({ center: qr.center, item_id: item.id, item_name: item.item_name, quantity, staff_id: staff.id, staff_name: staff.name, action })
    return NextResponse.json({ ok: true, vehicle: after })
  } catch (e) {
    return fail(e as { code?: string; message?: string })
  }
}
