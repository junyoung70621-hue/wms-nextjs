// 택시 실적자료(전월 20일 ~ 당월 19일 청구) + 납품/불량확인서 받기 — 서버 전용 (route handler 에서만 import)
//   단말기 = taxi_deliveries (수기 등록 + 기사 앱 전달 모두 여기 있음)
//   소모품·대폐차 = taxi_handovers 의 전달 건 (기사 앱에서만 생김)
import { createHmac } from 'node:crypto'
import ExcelJS from 'exceljs'
import { getSupabaseAdmin } from './supabaseAdmin'
import { isRemovalRow } from './taxiHoldings'

export const DRIVER_ORIGIN = process.env.TAXI_DRIVER_ORIGIN || 'https://atec-taxidriver.vercel.app'
const DEVICES = ['T600', 'T600(지방)', 'T300']

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>
/** Supabase 는 한 번에 1000줄까지만 줌 → 끝까지 나눠 받기 */
export async function all<T>(page: (a: number, b: number) => Page<T>): Promise<T[]> {
  const out: T[] = []
  for (let a = 0; ; a += 1000) {
    const { data, error } = await page(a, a + 999)
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
    if (!data || data.length < 1000) return out
  }
}

export interface PerfTerminal { delivery_date: string; driver_name: string; dealer_name: string | null; device_type: string; trcn_id: string; handover_id: string | null; notes: string | null }
export interface PerfHandover { handover_date: string; driver_name: string; dealer_name: string; materials: { item: string; qty: number }[]; replacements: { device_type: string; qty: number }[] | null }

export async function loadPerformance(from: string, to: string) {
  const db = getSupabaseAdmin()
  const [terminals, handovers] = await Promise.all([
    all<PerfTerminal>((a, b) => db.from('taxi_deliveries').select('delivery_date,driver_name,dealer_name,device_type,trcn_id,handover_id,notes')
      .gte('delivery_date', from).lte('delivery_date', to).order('delivery_date').order('id').range(a, b)),
    all<PerfHandover>((a, b) => db.from('taxi_handovers').select('handover_date,driver_name,dealer_name,materials,replacements')
      .eq('kind', 'delivery').neq('status', 'void').gte('handover_date', from).lte('handover_date', to).order('signed_at').order('id').range(a, b)),
  ])
  // '보유에서 빼기' 기록은 배송이 아님 → 청구 제외 (notes 가 대부분 null 이라 DB 필터 대신 여기서)
  return { terminals: terminals.filter(t => !isRemovalRow(t)), handovers }
}

// 대폐차 기종별 (T300·T600, 지방 T600 은 T600)
const SWAPS = ['T300', 'T600'] as const
const swapsOf = (h: PerfHandover, dev: string) => (h.replacements ?? []).filter(r => r.device_type.startsWith(dev)).reduce((s, r) => s + r.qty, 0)

/** 화면용 합계 */
export function summarize({ terminals, handovers }: Awaited<ReturnType<typeof loadPerformance>>) {
  const devices: Record<string, number> = {}
  for (const t of terminals) devices[t.device_type] = (devices[t.device_type] ?? 0) + 1
  const mats = new Map<string, number>()
  for (const h of handovers) for (const m of h.materials) mats.set(m.item, (mats.get(m.item) ?? 0) + m.qty)
  return {
    total: terminals.length, devices, swaps: Object.fromEntries(SWAPS.map(k => [k, handovers.reduce((s, h) => s + swapsOf(h, k), 0)])) as Record<string, number>,
    materials: [...mats].map(([item, qty]) => ({ item, qty })),
    dealers: new Set([...terminals.map(t => t.dealer_name ?? ''), ...handovers.map(h => h.dealer_name)].filter(Boolean)).size,
  }
}

/** 실적자료 엑셀: 요약(대리점 × 기종·소모품) + 단말기 상세 + 소모품 상세 */
export async function performanceXlsx(from: string, to: string, d: Awaited<ReturnType<typeof loadPerformance>>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const font = { name: '맑은 고딕', size: 10 }
  const head = (ws: ExcelJS.Worksheet, cols: { h: string; w: number }[]) => {
    ws.columns = cols.map(c => ({ header: c.h, width: c.w }))
    ws.getRow(1).font = { ...font, bold: true }
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } }
    ws.views = [{ state: 'frozen', ySplit: 1 }]
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } }
  }

  // 요약
  const items = [...new Set(d.handovers.flatMap(h => h.materials.map(m => m.item)))]
  const devices = [...DEVICES, ...new Set(d.terminals.map(t => t.device_type).filter(x => !DEVICES.includes(x)))]
  const byDealer = new Map<string, Map<string, number>>()
  const add = (dealer: string, k: string, n: number) => {
    const m = byDealer.get(dealer) ?? new Map<string, number>(); m.set(k, (m.get(k) ?? 0) + n); byDealer.set(dealer, m)
  }
  for (const t of d.terminals) add(t.dealer_name ?? '(대리점 없음)', t.device_type, 1)
  for (const h of d.handovers) {
    for (const m of h.materials) add(h.dealer_name, m.item, m.qty)
    for (const k of SWAPS) if (swapsOf(h, k)) add(h.dealer_name, `대폐차(${k})`, swapsOf(h, k))
  }
  const keys = [...devices, '단말기 합계', ...SWAPS.map(k => `대폐차(${k})`), ...items]
  const sum = wb.addWorksheet('요약')
  sum.addRow([`택시 단말기 실적자료  ${from} ~ ${to}`]).font = { ...font, bold: true, size: 13 }
  sum.addRow([])
  const hr = sum.addRow(['대리점', ...keys]); hr.font = { ...font, bold: true }
  const tot = new Map<string, number>()
  for (const [dealer, m] of [...byDealer].sort((a, b) => a[0].localeCompare(b[0], 'ko'))) {
    m.set('단말기 합계', devices.reduce((s, k) => s + (m.get(k) ?? 0), 0))
    sum.addRow([dealer, ...keys.map(k => m.get(k) || null)]).font = font
    for (const k of keys) tot.set(k, (tot.get(k) ?? 0) + (m.get(k) ?? 0))
  }
  sum.addRow(['합계', ...keys.map(k => tot.get(k) || 0)]).font = { ...font, bold: true }
  sum.columns = [{ width: 22 }, ...keys.map(k => ({ width: Math.max(9, k.length * 1.6 + 2) }))]
  sum.views = [{ state: 'frozen', ySplit: 3, xSplit: 1 }]

  const t = wb.addWorksheet('단말기')
  head(t, [{ h: '배송일', w: 12 }, { h: '기사', w: 10 }, { h: '대리점', w: 20 }, { h: '기종', w: 11 }, { h: '단말기번호', w: 14 }, { h: '등록', w: 8 }])
  for (const r of d.terminals) t.addRow([r.delivery_date, r.driver_name, r.dealer_name, r.device_type, r.trcn_id, r.handover_id ? '기사 앱' : '수기']).font = font

  const m = wb.addWorksheet('소모품')
  head(m, [{ h: '전달일', w: 12 }, { h: '기사', w: 10 }, { h: '대리점', w: 20 }, { h: '품목', w: 22 }, { h: '수량', w: 8 }])
  for (const h of d.handovers) {
    for (const x of h.materials) m.addRow([h.handover_date, h.driver_name, h.dealer_name, x.item, x.qty]).font = font
    for (const k of SWAPS) if (swapsOf(h, k)) m.addRow([h.handover_date, h.driver_name, h.dealer_name, `대폐차(${k})`, swapsOf(h, k)]).font = font
  }
  return Buffer.from(await wb.xlsx.writeBuffer())
}

// ── 확인서: 기사 앱이 만드는 엑셀을 서명 링크로 받아 옴 (양식은 기사 앱 한 곳에만)
//   XLSX_LINK_SECRET = 기사 앱과 같은 값 (wms-nextjs2 src/lib/handoverNotify.ts 의 sign 과 같은 방식)
function sign(payload: string): string {
  const key = process.env.XLSX_LINK_SECRET
  if (!key) throw new Error('XLSX_LINK_SECRET 없음')
  return createHmac('sha256', key).update(payload).digest('base64url').slice(0, 32)
}
export const confirmUrl = (id: string) => `${DRIVER_ORIGIN}/api/handovers/${id}/xlsx?t=${sign(`xlsx:${id}`)}`
// 업무 마감 엑셀 (기사 앱 /api/day-close 의 dayPayload 와 같은 모양). 코스는 비워 두면 기사 앱이 그날 기록에서 고름.
//   held = 기사 보유 양품 'T600.T300' → 현황표 재고수량 칸. 오늘은 현재 보유를 넣고, 지난 날짜는 그때 값을 몰라 0.0(빈칸)
// ponytail: 지난 날짜 재고수량이 필요하면 마감 때 held 를 DB 에 저장해 두고 읽기
export function dayCloseUrl(driverId: string, date: string, held = '0.0'): string {
  return `${DRIVER_ORIGIN}/api/day-close?driver=${driverId}&date=${date}&course=&held=${held}&t=${sign(`day:${driverId}:${date}::${held}`)}`
}
/** 엑셀 첫 시트 → 화면용 표: 칸 글자(수식은 저장된 값) + 병합 범위('A1:AI1') */
export async function sheetGrid(buf: ArrayBuffer): Promise<{ rows: string[][]; merges: string[] }> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buf)
  const ws = wb.worksheets[0]
  const rows: string[][] = []
  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r), cells: string[] = []
    for (let c = 1; c <= ws.columnCount; c++) { const x = row.getCell(c); cells.push(x.value == null ? '' : x.text.trim()) }   // 빈 병합 칸은 .text 가 오류
    rows.push(cells)
  }
  return { rows, merges: (ws.model as { merges?: string[] }).merges ?? [] }
}
export async function fetchConfirm(id: string): Promise<ArrayBuffer> {
  const r = await fetch(confirmUrl(id), { signal: AbortSignal.timeout(20_000), cache: 'no-store' })
  if (!r.ok) throw new Error(`확인서 받기 실패 (${r.status})`)
  return r.arrayBuffer()
}

export interface HandoverRow {
  id: string; kind: 'delivery' | 'pickup'; handover_date: string; signed_at: string; driver_id: string; driver_name: string; dealer_name: string
  terminals: { trcn_id: string; device_type: string; reason?: string }[]; materials: { item: string; qty: number }[]
  dealer_signer_name: string; status: string; replacements?: { device_type: string; qty: number }[] | null
}
export const HANDOVER_SELECT = 'id,kind,handover_date,signed_at,driver_id,driver_name,dealer_name,terminals,materials,replacements,dealer_signer_name,status'
export const confirmName = (h: Pick<HandoverRow, 'kind' | 'dealer_name' | 'handover_date'>) =>
  `${h.kind === 'pickup' ? '불량확인서' : '납품확인서'}_${h.dealer_name.replace(/[\\/:*?"<>|]/g, '')}_${h.handover_date}`
