import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { requireTaxiUser } from '@/lib/taxiAuth'
import { TAXI_TABLE, TAXI_DELIVERY_TABLE } from '@/lib/taxiTracking'
import { planRestore, removalDate, appendNote, REMOVED_MARK, type Move, type Delv } from '@/lib/taxiHoldings'
import { all } from '@/lib/taxiReport'

// 기사 보유 수정 (자재센터·관리자). 모든 수정은 흔적을 남김:
//   복구·기사변경 → 출고 기록 notes / 서명 기록 → 인수인계 review_note / 빼기 → 배송 기록 notes / 소모품 → 원장 memo
// body.action:
//   restore-plan | restore { trcn_ids }        잘못된 배송 취소 → 다시 기사 보유 (서명된 기사 앱 기록 포함)
//   transfer { out_ids, driver_name }          담당 기사 변경
//   remove   { out_ids, reason }               보유에서 빼기 (실적 청구 제외)
//   materials { driver_id, item_name, qty, reason }  소모품 보유 수량을 qty 로 맞춤 (창고 재고는 그대로)
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MOVE = 'id,trcn_id,direction,driver_name,device_type,upload_date,uploaded_at,notes'
const ids = (v: unknown, re: RegExp) => [...new Set((Array.isArray(v) ? v : []).map(x => String(x).trim()).filter(x => re.test(x)))].slice(0, 300)

// GET: 기사가 대리점에서 받아 아직 자재센터 불량입고 전인 것 (기사 앱 회수 기록, 90일)
//   단말기: 회수일 이후(같은 날 포함) 입고 기록이 없으면 아직 기사에게 있음 / 자재: 그런 단말기가 남은 회수 건의 자재
//   { pickups: { [기사 호칭]: { terminals: [{trcn_id, device_type, reason, dealer, date}], materials: [{item, qty, dealer, date}] } } }
export async function GET() {
  const a = await requireTaxiUser(false); if (a.res) return a.res
  const db = getSupabaseAdmin()
  const since = new Date(Date.now() + 9 * 3600_000 - 90 * 86400_000).toISOString().slice(0, 10)
  type H = { driver_name: string; dealer_name: string; handover_date: string; terminals: { trcn_id: string; device_type: string; reason?: string }[]; materials: { item: string; qty: number }[] }
  let hs: H[]
  try {
    hs = await all<H>((x, y) => db.from('taxi_handovers').select('driver_name,dealer_name,handover_date,terminals,materials')
      .eq('kind', 'pickup').neq('status', 'void').gte('handover_date', since).order('signed_at').order('id').range(x, y))
  } catch (e) { return bad((e as Error).message, 500) }
  const trcns = [...new Set(hs.flatMap(h => h.terminals.map(t => t.trcn_id)))]
  const lastIn = new Map<string, string>()
  for (let i = 0; i < trcns.length; i += 200) {
    const { data, error } = await db.from(TAXI_TABLE).select('trcn_id,upload_date').eq('direction', 'in').in('trcn_id', trcns.slice(i, i + 200))
    if (error) return bad(error.message, 500)
    for (const r of data ?? []) if ((lastIn.get(r.trcn_id) ?? '') < r.upload_date) lastIn.set(r.trcn_id, r.upload_date)
  }
  type Out = { terminals: { trcn_id: string; device_type: string; reason: string; dealer: string; date: string }[]; materials: { item: string; qty: number; dealer: string; date: string }[] }
  const pickups: Record<string, Out> = {}
  for (const h of hs) {
    const left = h.terminals.filter(t => (lastIn.get(t.trcn_id) ?? '') < h.handover_date)
    if (!left.length) continue
    const o = (pickups[h.driver_name] ??= { terminals: [], materials: [] })
    for (const t of left) o.terminals.push({ trcn_id: t.trcn_id, device_type: t.device_type, reason: t.reason ?? '', dealer: h.dealer_name, date: h.handover_date })
    for (const m of h.materials ?? []) if (m.qty > 0) o.materials.push({ item: m.item, qty: m.qty, dealer: h.dealer_name, date: h.handover_date })
  }
  return NextResponse.json({ pickups })
}

export async function POST(request: Request) {
  const a = await requireTaxiUser(true); if (a.res) return a.res
  const u = a.user
  const b = await request.json().catch(() => ({}))
  const db = getSupabaseAdmin()
  const now = new Date()
  const today = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10)
  const tag = (what: string) => `${what} ${today.slice(5).replace('-', '/')} ${u.name}`

  if (b.action === 'restore-plan' || b.action === 'restore') {
    const trcns = ids(b.trcn_ids, /^\d{6,12}$/)
    if (!trcns.length) return bad('단말기 번호를 넣어 주세요')
    const [mv, dv] = await Promise.all([
      db.from(TAXI_TABLE).select(MOVE).in('trcn_id', trcns),
      db.from(TAXI_DELIVERY_TABLE).select('id,trcn_id,delivery_date,delivered_at,dealer_name,notes,handover_id').in('trcn_id', trcns),
    ])
    if (mv.error || dv.error) return bad((mv.error ?? dv.error)!.message, 500)
    const plan = planRestore(trcns, (mv.data ?? []) as Move[], (dv.data ?? []) as Delv[])
    if (b.action === 'restore-plan') return NextResponse.json({ plan })

    const ok = plan.filter(p => p.ok)
    if (!ok.length) return NextResponse.json({ plan, restored: 0 })
    const dels = ok.flatMap(p => p.dels)
    // 1) 서명된 기사 앱 기록: 단말기만 빼고, 아무것도 안 남으면 무효 (먼저 해 두면 중간 실패해도 다시 누르면 이어서 됨)
    const hids = [...new Set(dels.map(d => d.handover_id).filter((x): x is string => !!x))]
    if (hids.length) {
      const { data: hs, error } = await db.from('taxi_handovers').select('id,terminals,materials,replacements,review_note').in('id', hids)
      if (error) return bad(error.message, 500)
      for (const h of hs ?? []) {
        const drop = new Set(dels.filter(d => d.handover_id === h.id).map(d => d.trcn_id))
        const terminals = (h.terminals as { trcn_id: string }[]).filter(t => !drop.has(t.trcn_id))
        const note = `${tag('보유복구')}: ${[...drop].join(', ')} 제외`
        const empty = !terminals.length && !((h.materials ?? []) as unknown[]).length && !((h.replacements ?? []) as unknown[]).length
        const { error: ue } = await db.from('taxi_handovers').update({
          terminals, review_note: appendNote(h.review_note, note),
          ...(empty ? { status: 'void', voided_at: now.toISOString(), void_reason: note, voided_by: UUID.test(u.id) ? u.id : null } : {}),
        }).eq('id', h.id)
        if (ue) return bad(ue.message, 500)
      }
    }
    // 2) 배송 기록 삭제 → 다시 기사 보유
    const { error: de } = await db.from(TAXI_DELIVERY_TABLE).delete().in('id', dels.map(d => d.id))
    if (de) return bad(de.message, 500)
    // 3) 흔적: 출고 기록 메모
    const notes = new Map(((mv.data ?? []) as (Move & { notes: string | null })[]).map(m => [m.id, m.notes]))
    await Promise.all(ok.map(p => db.from(TAXI_TABLE).update({
      notes: appendNote(notes.get(p.out.id) ?? null, `${tag('보유복구')}: ${p.dels.map(d => `${d.dealer_name ?? '대리점 없음'} ${d.delivery_date} 배송`).join(', ')} 취소`),
    }).eq('id', p.out.id)))
    return NextResponse.json({ plan, restored: ok.length })
  }

  if (b.action === 'transfer' || b.action === 'remove') {
    const outIds = ids(b.out_ids, UUID)
    if (!outIds.length) return bad('단말기를 선택해 주세요')
    const { data: outs, error } = await db.from(TAXI_TABLE).select(MOVE).in('id', outIds).eq('direction', 'out')
    if (error) return bad(error.message, 500)
    if (!outs?.length) return bad('선택한 출고 기록이 없습니다')

    if (b.action === 'transfer') {
      const to = String(b.driver_name ?? '').trim()
      const { data: dr } = await db.from('taxi_drivers').select('name').eq('name', to).maybeSingle()
      if (!dr) return bad('기사를 찾을 수 없습니다')
      const rows = outs.filter(o => o.driver_name !== to)
      for (const o of rows) {
        const { error: ue } = await db.from(TAXI_TABLE).update({
          driver_name: to, notes: appendNote(o.notes, `${tag('기사변경')}: ${o.driver_name ?? '미지정'} → ${to}`),
        }).eq('id', o.id)
        if (ue) return bad(ue.message, 500)
      }
      return NextResponse.json({ ok: true, changed: rows.length })
    }

    const reason = String(b.reason ?? '').trim().slice(0, 100)
    if (!reason) return bad('빼는 사유를 적어 주세요')
    const deliveryId = crypto.randomUUID()
    const { error: ie } = await db.from(TAXI_DELIVERY_TABLE).insert(outs.map(o => ({
      delivery_id: deliveryId, trcn_id: o.trcn_id, device_type: o.device_type, driver_name: o.driver_name ?? '',
      dealer_name: null, delivery_date: removalDate(today, o.upload_date), delivered_by: u.id,
      delivered_at: now.toISOString(), notes: `${REMOVED_MARK}: ${reason} (${u.name})`,
    })))
    if (ie) return bad(ie.message, 500)
    return NextResponse.json({ ok: true, removed: outs.length })
  }

  if (b.action === 'materials') {
    const driverId = String(b.driver_id ?? ''), item = String(b.item_name ?? '').trim()
    const qty = Number(b.qty), reason = String(b.reason ?? '').trim().slice(0, 100)
    if (!UUID.test(driverId) || !item) return bad('기사와 품목을 골라 주세요')
    if (!Number.isInteger(qty) || qty < 0 || qty > 99999) return bad('수량은 0 이상 정수로 넣어 주세요')
    if (!reason) return bad('수정 사유를 적어 주세요')
    const { data: led, error } = await db.from('taxi_driver_materials').select('driver_id,warehouse_id,qty,created_at')
      .eq('item_name', item).order('created_at', { ascending: false })
    if (error) return bad(error.message, 500)
    if (!led?.length) return bad('원장에 없는 품목입니다')
    const cur = led.filter(r => r.driver_id === driverId).reduce((s, r) => s + r.qty, 0)
    if (cur === qty) return bad('지금 수량과 같습니다')
    const { error: ie } = await db.from('taxi_driver_materials').insert({
      driver_id: driverId, item_name: item, qty: qty - cur,
      warehouse_id: (led.find(r => r.driver_id === driverId && r.warehouse_id) ?? led.find(r => r.warehouse_id))?.warehouse_id ?? null,
      memo: `${tag('보유수정')}: ${cur} → ${qty} (${reason})`, created_by: u.id,
    })
    if (ie) return bad(ie.message, 500)
    return NextResponse.json({ ok: true, before: cur, after: qty })
  }

  return bad('알 수 없는 작업')
}
