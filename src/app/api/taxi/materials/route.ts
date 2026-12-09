import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { requireTaxiUser } from '@/lib/taxiAuth'
import { supabase } from '@/lib/supabase'
import { adjustStock } from '@/lib/stock'
import { giveItems, CONFIRM_DEFAULT_ITEMS } from '@/lib/taxiGiveItems'

// 소모품 기사 보유 = taxi_driver_materials 원장 합계 (+배정 / -반납·전달)

// ── 보유 현황 + 최근 원장 ──────────────────────────────────────────────────────
// ?picks=1 → 양품출고 소모품의 기억해 둔 창고 자재 { picks }
export async function GET(request: Request) {
  const a = await requireTaxiUser(false); if (a.res) return a.res
  if (new URL(request.url).searchParams.has('picks')) return NextResponse.json({ picks: await givePicks() })
  const { data, error } = await getSupabaseAdmin().from('taxi_driver_materials')
    .select('id,driver_id,warehouse_id,item_name,qty,handover_id,memo,created_at')
    .order('created_at', { ascending: false }).limit(5000)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const rows = data ?? []
  // ponytail: 원장 최근 5000건으로 합산 — 넘어가면 DB view(sum group by) 로
  const map = new Map<string, { driver_id: string; item_name: string; warehouse_id: number | null; qty: number }>()
  for (const r of rows) {
    const k = `${r.driver_id}|${r.item_name}`
    const e = map.get(k) ?? { driver_id: r.driver_id, item_name: r.item_name, warehouse_id: r.warehouse_id, qty: 0 }
    e.qty += r.qty
    map.set(k, e)
  }
  return NextResponse.json({
    holdings: [...map.values()].filter(h => h.qty !== 0).sort((x, y) => x.item_name.localeCompare(y.item_name)),
    ledger: rows.slice(0, 200),
  })
}

// ── 배정 / 반납 ─ body: { driver_id, warehouse_id, qty(>0), action:'assign'|'return', memo? }
//   배정: 창고 재고 -qty, 원장 +qty / 반납: 창고 재고 +qty, 원장 -qty — 둘 다 history 기록
export async function POST(request: Request) {
  const a = await requireTaxiUser(true); if (a.res) return a.res
  const u = a.user
  const b = await request.json()
  if (b.action === 'give') return give(b, u.id)
  const qty = Math.trunc(Number(b.qty))
  const action = b.action === 'return' ? 'return' : b.action === 'assign' ? 'assign' : null
  const warehouseId = Number(b.warehouse_id)
  if (!b.driver_id || !warehouseId || !action || !(qty > 0)) return NextResponse.json({ error: 'driver_id / warehouse_id / qty / action 확인' }, { status: 400 })
  const memo = String(b.memo ?? '').trim() || null

  const db = getSupabaseAdmin()
  const { data: driver } = await db.from('taxi_drivers').select('id,name').eq('id', b.driver_id).single()
  if (!driver) return NextResponse.json({ error: '기사 없음' }, { status: 404 })
  const { data: item } = await supabase.from('warehouse').select('id,item_name,location').eq('id', warehouseId).single()
  if (!item) return NextResponse.json({ error: '자재 없음' }, { status: 404 })
  if (item.location !== '자재센터') return NextResponse.json({ error: '자재센터 자재만 배정·반납할 수 있습니다' }, { status: 400 })

  if (action === 'return') {
    const { data: led } = await db.from('taxi_driver_materials').select('qty')
      .eq('driver_id', driver.id).eq('item_name', item.item_name)
    const held = (led ?? []).reduce((s, r) => s + r.qty, 0)
    if (held < qty) return NextResponse.json({ error: `반납 수량이 보유(${held}개)보다 많습니다` }, { status: 400 })
  }

  const delta = action === 'assign' ? -qty : qty
  const st = await adjustStock(item.id, delta, { last_modified_by: u.id, last_modified_at: new Date().toISOString() })
  if (!st.ok) return NextResponse.json({ error: st.error }, { status: 400 })

  const { error: le } = await db.from('taxi_driver_materials').insert({
    driver_id: driver.id, warehouse_id: item.id, item_name: item.item_name,
    qty: -delta, memo, created_by: u.id,
  })
  if (le) {
    await adjustStock(item.id, -delta)   // 원장 기록 실패 → 재고 되돌림
    return NextResponse.json({ error: le.message }, { status: 500 })
  }

  await supabase.from('history').insert({
    actor_id: u.id, item_id: item.id, action_type: action === 'assign' ? 'out' : 'in', quantity: qty,
    reason: `${action === 'assign' ? '택시기사 배정' : '택시기사 반납'}: ${driver.name}${memo ? ` (${memo})` : ''}`,
    // 기존 규칙: 출고는 빠진 센터(from), 입고는 들어온 센터(to)
    from_center: action === 'assign' ? item.location : null,
    to_center: action === 'return' ? item.location : null,
    snapshot_qty_before: st.before, snapshot_qty_after: st.after,
  })
  return NextResponse.json({ ok: true, before: st.before, after: st.after })
}

// ── 양품출고 때 같이 준 소모품 ─ body: { action:'give', driver_name, items:[{item_name, qty, warehouse_id}], memo? }
//   기사 앱 품목 이름 그대로 원장 +qty (기사 앱 전달 때 그 이름으로 빠짐)
//   창고: 품목마다 고른 자재센터 자재(박스)에서 -qty + 이력. warehouse_id 0 = 창고에 없는 품목(차감 안 함)
//   고른 자재는 app_settings(GIVE_MAP) 에 기억 → 다음 출고 때 그대로 (이름이 창고 자재와 1:1로 안 맞아서)
const GIVE_MAP = 'taxi_give_map'
const BOX_COLS = 'id,item_name,quantity,rack_no,shelf,box_no,location'

/** 기억해 둔 품목 → 창고 자재 { [기사 앱 품목]: 자재 행 | 0 } */
async function givePicks() {
  const db = getSupabaseAdmin()
  const { data } = await db.from('app_settings').select('value').eq('key', GIVE_MAP).maybeSingle()
  const map: Record<string, number> = data?.value ?? {}
  const ids = [...new Set(Object.values(map).filter(v => v > 0))]
  const { data: rows } = ids.length ? await supabase.from('warehouse').select(BOX_COLS).in('id', ids) : { data: [] }
  const byId = new Map((rows ?? []).filter(r => r.location === '자재센터').map(r => [r.id, r]))
  const picks: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(map)) if (v === 0 || byId.has(v)) picks[k] = v === 0 ? 0 : byId.get(v)
  return picks
}

async function give(b: { driver_name?: unknown; items?: unknown; memo?: unknown }, userId: string) {
  const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
  const db = getSupabaseAdmin()
  const name = String(b.driver_name ?? '').trim()
  const { data: ds, error: de } = await db.from('taxi_drivers').select('id,name').eq('name', name).limit(2)
  if (de) return bad(de.message, 500)
  if (ds?.length !== 1) return bad(`기사 관리에 등록된 기사가 아닙니다: ${name || '(없음)'}`)
  const { data: st } = await db.from('app_settings').select('value').eq('key', 'taxi_confirm_items').maybeSingle()
  const saved = st?.value?.items
  const allowed = new Set(giveItems(Array.isArray(saved) && saved.length ? saved : CONFIRM_DEFAULT_ITEMS).map(i => i.name))
  const memo = String(b.memo ?? '').trim().slice(0, 100) || '양품출고'
  const list: { item: string; qty: number; wid: number }[] = []
  for (const m of Array.isArray(b.items) ? b.items.slice(0, 100) : []) {
    const item = String(m?.item_name ?? ''), qty = Number(m?.qty), wid = Number(m?.warehouse_id)
    if (!allowed.has(item)) return bad(`기사 앱에 없는 품목: ${item}`)
    if (!Number.isInteger(qty) || qty < 1 || qty > 9999) return bad(`${item} 수량은 1~9999`)
    if (!Number.isInteger(wid) || wid < 0 || m?.warehouse_id == null) return bad(`${item}: 창고에서 뺄 자재를 고르세요`)
    list.push({ item, qty, wid })
  }
  if (!list.length) return bad('줄 소모품이 없습니다')
  const wids = [...new Set(list.map(l => l.wid).filter(w => w > 0))]
  const { data: whs } = wids.length ? await supabase.from('warehouse').select(BOX_COLS).in('id', wids) : { data: [] }
  const wh = new Map((whs ?? []).map(w => [w.id, w]))
  for (const l of list) if (l.wid > 0 && wh.get(l.wid)?.location !== '자재센터') return bad(`${l.item}: 자재센터 자재가 아닙니다`)

  // 창고 차감 — 하나라도 실패하면 앞에서 뺀 것 되돌리고 중단
  const done: { wid: number; qty: number; before: number; after: number; item: string }[] = []
  const undo = () => Promise.all(done.map(d => adjustStock(d.wid, d.qty)))
  for (const l of list.filter(l => l.wid > 0)) {
    const r = await adjustStock(l.wid, -l.qty, { last_modified_by: userId, last_modified_at: new Date().toISOString() })
    if (!r.ok) { await undo(); return bad(`${l.item} (${wh.get(l.wid)!.item_name}): ${r.error}`) }
    done.push({ wid: l.wid, qty: l.qty, before: r.before, after: r.after, item: l.item })
  }
  const { error } = await db.from('taxi_driver_materials').insert(list.map(l => ({
    driver_id: ds[0].id, warehouse_id: l.wid || null, item_name: l.item, qty: l.qty, created_by: userId, memo,
  })))
  if (error) { await undo(); return bad(error.message, 500) }

  if (done.length) await supabase.from('history').insert(done.map(d => ({
    actor_id: userId, item_id: d.wid, action_type: 'out', quantity: d.qty,
    reason: `택시기사 배정: ${ds[0].name} (${memo}, ${d.item})`, from_center: '자재센터', to_center: null,
    snapshot_qty_before: d.before, snapshot_qty_after: d.after,
  })))
  // 고른 자재 기억 (실패해도 출고는 끝난 것)
  const { data: cur } = await db.from('app_settings').select('value').eq('key', GIVE_MAP).maybeSingle()
  await db.from('app_settings').upsert({ key: GIVE_MAP, value: { ...(cur?.value ?? {}), ...Object.fromEntries(list.map(l => [l.item, l.wid])) },
    updated_at: new Date().toISOString() })
  return NextResponse.json({ ok: true, count: list.reduce((s, l) => s + l.qty, 0), deducted: done.reduce((s, d) => s + d.qty, 0) })
}
