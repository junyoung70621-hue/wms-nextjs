import { redirect } from 'next/navigation'
import QRCode from 'qrcode'
import { getSession } from '@/lib/session'
import { supabase } from '@/lib/supabase'
import { boxLabel } from '@/lib/boxQr'
import PrintButton from './PrintButton'

// 자재센터 박스 QR 라벨 인쇄 (사이드바 없는 독립 페이지). ?rack=10-1 이면 그 렉만.
//  ?kind=card : 현황표 카드 → /status-cards 로 이동 (센터 공용 화면)
// QR = 운영 도메인의 /rack-map 딥링크 → 폰 카메라 / 앱 상단 'QR 스캔'으로 박스 팝업 열림
const ORIGIN = process.env.APP_URL || 'https://amwarehouse.vercel.app'

type SP = Promise<{ [key: string]: string | string[] | undefined }>
type Box = { rack_no: string; shelf: string | null; box_no: string }

const cmp = (a: string | null, b: string | null) =>
  String(a ?? '').localeCompare(String(b ?? ''), 'ko', { numeric: true })
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

export default async function RackLabelsPage({ searchParams }: { searchParams: SP }) {
  const session = await getSession()
  const u = session.user
  const center = u ? (u.assigned_center ?? u.center) : ''
  // 수정 권한과 동일: 관리자 / 자재센터 직원(게스트 제외)
  if (!u || !(u.role === 'admin' || (center === '자재센터' && u.role !== 'guest'))) redirect('/rack-map')

  const sp = await searchParams
  const rack = one(sp.rack)?.trim() || null
  const cardHref = `/status-cards?center=${encodeURIComponent('자재센터')}${rack ? `&rack=${encodeURIComponent(rack)}` : ''}`
  if (one(sp.kind) === 'card') redirect(cardHref)

  const { data, error } = await supabase.from('warehouse').select('rack_no, shelf, box_no')
    .eq('location', '자재센터').not('rack_no', 'is', null).not('box_no', 'is', null)
  if (error) return <div className="p-6 text-[13px] text-[#D60051]">불러오기 실패: {error.message}</div>

  // 좌표 dedupe (한 박스에 여러 품목 → 라벨 1장)
  const seen = new Map<string, Box>()
  for (const r of (data ?? []) as Box[]) {
    if (!r.rack_no.trim() || !String(r.box_no).trim()) continue // 빈 문자열 위치(미지정 자재)는 라벨 제외
    const shelf = r.shelf?.trim() || null
    const k = `${r.rack_no}|${shelf ?? ''}|${r.box_no}`
    if (!seen.has(k)) seen.set(k, { rack_no: r.rack_no, shelf, box_no: String(r.box_no).trim() })
  }
  const all = [...seen.values()].sort((a, b) =>
    cmp(a.rack_no, b.rack_no) || cmp(a.shelf, b.shelf) || cmp(a.box_no, b.box_no))
  const racks = [...new Set(all.map(b => b.rack_no))]
  const boxes = rack ? all.filter(b => b.rack_no === rack) : all

  const labels = await Promise.all(boxes.map(async b => {
    const p = new URLSearchParams({ rack: b.rack_no, ...(b.shelf ? { shelf: b.shelf } : {}), box: b.box_no })
    const svg = await QRCode.toString(`${ORIGIN}/rack-map?${p}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
    return { ...b, svg }
  }))

  return (
    <main className="min-h-screen bg-white p-6 print:p-0">
      <style>{'@page { size: A4; margin: 8mm } .qr svg { width: 100%; height: 100% }'}</style>
      <div className="flex items-start justify-between gap-3 mb-5 print:hidden">
        <div>
          <h1 className="text-[18px] font-bold text-[#111111]">자재센터 박스 QR 라벨{rack ? ` · 랙 ${rack}` : ''}</h1>
          <p className="text-[12px] text-[#5A666F] mt-0.5">{labels.length}개 박스 · A4 한 장 40개(5×8) · 잘라서 박스 정면에 부착</p>
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
            <span className="h-8 px-3 inline-flex items-center text-[12px] rounded-md border border-[#D60051] bg-[#FCEEF3] text-[#D60051] font-semibold">박스 QR 라벨</span>
            <a href={cardHref} className="h-8 px-3 inline-flex items-center text-[12px] rounded-md border border-[#E3E1DE] text-[#2F3941]">현황표 카드 (A6)</a>
            <form method="get" className="flex items-center gap-1.5 ml-2">
              <select name="rack" defaultValue={rack ?? ''} className="h-8 px-2 text-[12px] rounded-md border border-[#E3E1DE] bg-white">
                <option value="">전체 렉</option>
                {racks.map(r => <option key={r} value={r}>렉 {r}</option>)}
              </select>
              <button className="h-8 px-3 text-[12px] rounded-md border border-[#E3E1DE] bg-white text-[#2F3941]">보기</button>
            </form>
          </div>
        </div>
        <PrintButton />
      </div>

      {labels.length === 0 ? (
        <p className="text-[13px] text-[#8A949C]">박스 번호가 등록된 자재가 없습니다.</p>
      ) : (
        // 라벨 1칸 ≈ 38×34mm (글자 위 + QR 22mm 아래), A4 5열×8줄 = 40개
        <div className="grid grid-cols-5 gap-[1.5mm] w-[194mm]">
          {labels.map(l => (
            <div key={`${l.rack_no}|${l.shelf}|${l.box_no}`}
              className="label flex flex-col items-center justify-center border border-dashed border-[#9AA3AA] h-[33.5mm] px-[1mm] break-inside-avoid">
              <div className="text-[9.5pt] font-bold text-[#111111] leading-none whitespace-nowrap tracking-tight">
                {boxLabel(l.rack_no, l.shelf, l.box_no)}
              </div>
              <div className="qr w-[22mm] h-[22mm] mt-[1.5mm]" dangerouslySetInnerHTML={{ __html: l.svg }} />
            </div>
          ))}
        </div>
      )}
    </main>
  )
}
