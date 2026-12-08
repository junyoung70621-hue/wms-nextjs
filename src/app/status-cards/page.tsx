import { redirect } from 'next/navigation'
import QRCode from 'qrcode'
import { getSession } from '@/lib/session'
import { supabase } from '@/lib/supabase'
import { getViewableCenters } from '@/constants/centers'
import { isMissingTable } from '@/lib/field'
import { canEditTemplate, normalizeTemplate, DEFAULT_TEMPLATE, type CardTemplate } from '@/lib/statusCard'
import StatusCards, { type Card } from './StatusCards'

// 자재창고 현황표 카드 인쇄 (A6, A4 가로 2×2). 재고현황 '현황표 인쇄' / 자재창고지도에서 진입
//  처음엔 빈 4칸(A4 한 장) — 빈 칸 눌러 자재 찾아 넣기·직접 입력. ids(재고현황에서 고른 자재)·rack 이 오면 그것으로 채워 시작
//  ?center=강남센터  ?ids=1,2,3 (선택 자재만)  ?rack=10-1 (자재센터 렉 필터)
// QR = 운영 도메인 /rack-map 딥링크 — 렉·박스가 있는 자재만 (자재센터)
const ORIGIN = process.env.APP_URL || 'https://amwarehouse.vercel.app'
type SP = Promise<{ [key: string]: string | string[] | undefined }>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)
const cmp = (a: string | null, b: string | null) => String(a ?? '').localeCompare(String(b ?? ''), 'ko', { numeric: true })

async function loadTemplate(center: string): Promise<{ template: CardTemplate; dbReady: boolean }> {
  const { data, error } = await supabase.from('status_card_template').select('settings').eq('center', center).maybeSingle()
  if (error && isMissingTable(error)) return { template: DEFAULT_TEMPLATE, dbReady: false }
  return { template: normalizeTemplate(data?.settings), dbReady: true }
}

export default async function StatusCardsPage({ searchParams }: { searchParams: SP }) {
  const u = (await getSession()).user
  if (!u) redirect('/warehouse')
  const viewable = getViewableCenters(u.role, u.assigned_center ?? u.center)
  const sp = await searchParams
  const want = one(sp.center)
  const center = want && viewable.includes(want) ? want : viewable[0]
  if (!center) redirect('/warehouse')
  const rack = one(sp.rack)?.trim() || null
  const ids = (one(sp.ids) ?? '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 3000)

  let q = supabase.from('warehouse')
    .select('id, rack_no, shelf, box_no, item_name, category_large, category_mid, erp_code')
    .eq('location', center)
  if (ids.length) q = q.in('id', ids)
  const [{ data, error }, { template, dbReady }] = await Promise.all([q, loadTemplate(center)])
  if (error) return <div className="p-6 text-[13px] text-[#D60051]">불러오기 실패: {error.message}</div>

  const all = (data ?? []).map(r => ({
    ...r,
    rack_no: r.rack_no?.trim() || null, shelf: r.shelf?.trim() || null, box_no: String(r.box_no ?? '').trim() || null,
  })).sort((a, b) => cmp(a.rack_no, b.rack_no) || cmp(a.shelf, b.shelf) || cmp(a.box_no, b.box_no) || cmp(a.item_name, b.item_name))
  const racks = [...new Set(all.map(r => r.rack_no).filter(Boolean) as string[])]
  const rows = rack ? all.filter(r => r.rack_no === rack) : all

  const cards: Card[] = await Promise.all(rows.map(async r => {
    let svg: string | null = null
    if (r.rack_no && r.box_no) {
      const p = new URLSearchParams({ rack: r.rack_no, ...(r.shelf ? { shelf: r.shelf } : {}), box: r.box_no })
      svg = await QRCode.toString(`${ORIGIN}/rack-map?${p}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
    }
    return { ...r, svg }
  }))

  return (
    <StatusCards
      center={center} rack={rack} racks={racks} hasIds={ids.length > 0} cards={cards}
      template={template} dbReady={dbReady} canEdit={canEditTemplate(u, center)} origin={ORIGIN}
    />
  )
}
