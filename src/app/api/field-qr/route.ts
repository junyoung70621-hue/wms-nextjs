import { NextResponse } from 'next/server'
import { getSession } from '@/lib/session'
import { supabase } from '@/lib/supabase'
import { manageableCenters, newToken, isMissingTable, DB_SETUP_MSG } from '@/lib/field'
import { canReissueCenterQr } from '@/constants/centers'

// 현장 QR 관리 (관리자 / 버스센터 센터장): 센터 창고 QR + 현장직원(이름) 차량 QR + 차량 재고 조회
async function auth(center: string | null) {
  const u = (await getSession()).user
  const centers = manageableCenters(u)
  if (!centers.length) return { error: NextResponse.json({ error: '권한 없음' }, { status: 403 }) }
  const c = center && centers.includes(center) ? center : centers[0]
  return { centers, center: c, canReissueCenter: canReissueCenterQr(u!.role) }
}
const fail = (e: { code?: string; message?: string }) =>
  NextResponse.json({ error: isMissingTable(e) ? DB_SETUP_MSG : e.message }, { status: 500 })

// GET ?center= : 센터 QR(없으면 생성) + 직원 목록 + 직원별 차량 재고 + 현황표용 자재 집계
// GET ?log=<직원id> : 그 직원 최근 가져가기·반납·사용 이력
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams
  const logId = Number(sp.get('log')) || 0
  if (logId) {
    const { data: row } = await supabase.from('field_qr').select('center').eq('id', logId).maybeSingle()
    const a = await auth(row?.center ?? null)
    if ('error' in a) return a.error
    if (!row || a.center !== row.center) return NextResponse.json({ error: '권한 없음' }, { status: 403 })
    const { data, error } = await supabase.from('vehicle_stock_log')
      .select('*').eq('staff_id', logId).order('created_at', { ascending: false }).limit(50)
    if (error) return fail(error)
    return NextResponse.json({ logs: data ?? [] })
  }

  const a = await auth(sp.get('center'))
  if ('error' in a) return a.error

  const res = await supabase.from('field_qr').select('*').eq('center', a.center).order('kind').order('name')
  if (res.error) return fail(res.error)
  let rows = res.data
  if (!rows!.some(r => r.kind === 'center')) {
    const ins = await supabase.from('field_qr').insert({ kind: 'center', center: a.center, token: newToken() }).select('*')
    if (ins.error) return fail(ins.error)
    rows = [...ins.data, ...rows!]
  }

  const staffIds = rows!.filter(r => r.kind === 'staff').map(r => r.id)
  const { data: vs } = staffIds.length
    ? await supabase.from('vehicle_stock').select('staff_id, item_id, quantity, warehouse(item_name, quantity)').in('staff_id', staffIds).gt('quantity', 0)
    : { data: [] }
  const vehicle = new Map<number, { item_id: number; item_name: string; quantity: number }[]>()
  // 현황표: 차량에 실린 자재별 창고 수량·차량 합계
  const items = new Map<number, { item_id: number; item_name: string; center_qty: number; held: number }>()
  for (const v of vs ?? []) {
    const w = v.warehouse as unknown as { item_name: string; quantity: number } | null
    const name = w?.item_name ?? '-'
    const arr = vehicle.get(v.staff_id) ?? []
    arr.push({ item_id: v.item_id, item_name: name, quantity: v.quantity })
    vehicle.set(v.staff_id, arr)
    const it = items.get(v.item_id) ?? { item_id: v.item_id, item_name: name, center_qty: w?.quantity ?? 0, held: 0 }
    it.held += v.quantity
    items.set(v.item_id, it)
  }

  return NextResponse.json({
    centers: a.centers, center: a.center, canReissueCenter: a.canReissueCenter,
    centerQr: rows!.find(r => r.kind === 'center'),
    staff: rows!.filter(r => r.kind === 'staff').map(r => ({ ...r, vehicle: vehicle.get(r.id) ?? [] })),
    items: [...items.values()].sort((x, y) => x.item_name.localeCompare(y.item_name, 'ko', { numeric: true })),
  })
}

// POST {center, name}: 현장직원 추가 (차량 QR 발급)
export async function POST(request: Request) {
  const { center, name } = await request.json().catch(() => ({}))
  const a = await auth(center)
  if ('error' in a) return a.error
  const n = typeof name === 'string' ? name.trim() : ''
  if (!n || n.length > 20) return NextResponse.json({ error: '이름을 입력해 주세요 (20자 이내)' }, { status: 400 })
  const { error } = await supabase.from('field_qr').insert({ kind: 'staff', center: a.center, name: n, token: newToken() })
  if (error) return fail(error)
  return NextResponse.json({ ok: true })
}

// 대상 행 + 그 센터 관리 권한 확인
async function target(id: unknown) {
  const { data: row } = await supabase.from('field_qr').select('id, kind, center').eq('id', Number(id) || 0).maybeSingle()
  if (!row) return { error: NextResponse.json({ error: '대상 없음' }, { status: 404 }) }
  const a = await auth(row.center)
  if ('error' in a && a.error) return { error: a.error }
  if (a.center !== row.center) return { error: NextResponse.json({ error: '권한 없음' }, { status: 403 }) }
  return { row, canReissueCenter: a.canReissueCenter, error: undefined }
}

// PATCH {id, action: 'reissue' | 'deactivate' | 'activate' | 'rename', name?}
//  reissue: 새 QR 코드 발급(분실·유출 시 옛 QR 무효) — 라벨 다시 인쇄 필요
export async function PATCH(request: Request) {
  const { id, action, name } = await request.json().catch(() => ({}))
  const t = await target(id)
  if (t.error) return t.error
  if (t.row.kind === 'center' && !t.canReissueCenter) return NextResponse.json({ error: '권한 없음' }, { status: 403 })

  const n = typeof name === 'string' ? name.trim() : ''
  if (action === 'rename' && (t.row.kind !== 'staff' || !n || n.length > 20)) {
    return NextResponse.json({ error: '이름을 입력해 주세요 (20자 이내)' }, { status: 400 })
  }
  const update = action === 'reissue' ? { token: newToken() }
    : action === 'deactivate' ? { active: false }
    : action === 'activate' ? { active: true }
    : action === 'rename' ? { name: n } : null
  if (!update) return NextResponse.json({ error: '잘못된 작업' }, { status: 400 })
  const { error } = await supabase.from('field_qr').update(update).eq('id', id)
  if (error) return fail(error)
  return NextResponse.json({ ok: true })
}

// DELETE {id}: 현장직원 삭제 — 차량이 비었을 때만 (남은 자재는 먼저 창고 QR로 반납). 이력은 이름과 함께 보존
export async function DELETE(request: Request) {
  const { id } = await request.json().catch(() => ({}))
  const t = await target(id)
  if (t.error) return t.error
  if (t.row.kind !== 'staff') return NextResponse.json({ error: '창고 QR은 삭제할 수 없습니다 (재발급만 가능)' }, { status: 400 })

  const { data: vs } = await supabase.from('vehicle_stock').select('quantity').eq('staff_id', t.row.id).gt('quantity', 0)
  const left = (vs ?? []).reduce((s, v) => s + v.quantity, 0)
  if (left > 0) return NextResponse.json({ error: `차량에 자재 ${left}개가 남아 있습니다. 창고 QR에서 먼저 반납해 주세요.` }, { status: 409 })

  const { error } = await supabase.from('field_qr').delete().eq('id', t.row.id)
  if (error) return fail(error)
  return NextResponse.json({ ok: true })
}
