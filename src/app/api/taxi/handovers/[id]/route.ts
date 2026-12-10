import { NextResponse } from 'next/server'
import { getSession } from '@/lib/session'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { TAXI_DELIVERY_TABLE } from '@/lib/taxiTracking'
import { appendNote } from '@/lib/taxiHoldings'
import { canDeleteHandover } from '@/lib/taxiAuth'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

// 납품확인서 탭 '삭제' (관리자·자재센터 자재파트): body { reason }. 행은 남기고 무효(void) — '보유복구'와 같은 방식:
//   소모품 원장은 반대 줄로 0 → 배송 기록 삭제(단말기 다시 기사 보유) → 마지막에 무효 표시
// ponytail: 한 트랜잭션은 아님. 단계마다 다시 해도 같은 결과라 중간에 실패하면 다시 누르면 이어서 됨
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = (await getSession()).user
  if (!u) return bad('로그인 필요', 401)
  if (!canDeleteHandover(u)) return bad('삭제는 관리자·자재파트만 할 수 있습니다', 403)
  const { id } = await params
  if (!UUID.test(id)) return bad('잘못된 기록')
  const reason = String((await request.json().catch(() => null))?.reason ?? '').trim().slice(0, 200)
  if (!reason) return bad('삭제 사유를 적어 주세요')
  const db = getSupabaseAdmin()
  const { data: h } = await db.from('taxi_handovers').select('id,driver_id,review_note').eq('id', id).neq('status', 'void').maybeSingle()
  if (!h) return bad('기록을 찾을 수 없습니다 (이미 삭제됐을 수 있어요)', 404)
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(5, 10).replace('-', '/')
  const note = `삭제 ${today} ${u.name}: ${reason}`
  const by = UUID.test(u.id) ? u.id : null

  const { data: led, error: le } = await db.from('taxi_driver_materials').select('item_name,warehouse_id,qty').eq('handover_id', id)
  if (le) return bad(le.message, 500)
  const net = new Map<string, { qty: number; warehouse_id: number | null }>()
  for (const r of led ?? []) { const e = net.get(r.item_name) ?? { qty: 0, warehouse_id: r.warehouse_id }; e.qty += r.qty; net.set(r.item_name, e) }
  const back = [...net].filter(([, e]) => e.qty !== 0)
    .map(([item_name, e]) => ({ driver_id: h.driver_id, warehouse_id: e.warehouse_id, item_name, qty: -e.qty, handover_id: id, memo: note, created_by: by }))
  if (back.length) { const { error } = await db.from('taxi_driver_materials').insert(back); if (error) return bad(error.message, 500) }

  const { error: de } = await db.from(TAXI_DELIVERY_TABLE).delete().eq('handover_id', id)
  if (de) return bad(de.message, 500)

  const { error: ue } = await db.from('taxi_handovers').update({
    status: 'void', voided_at: new Date().toISOString(), void_reason: note, voided_by: by, review_note: appendNote(h.review_note, note),
  }).eq('id', id)
  if (ue) return bad(ue.message, 500)
  return NextResponse.json({ ok: true })
}
