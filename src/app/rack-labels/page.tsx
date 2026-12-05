import { redirect } from 'next/navigation'
import QRCode from 'qrcode'
import { getSession } from '@/lib/session'
import { supabase } from '@/lib/supabase'
import { boxLabel } from '@/lib/boxQr'
import PrintButton from './PrintButton'

// 자재센터 인쇄 (사이드바 없는 독립 페이지). ?rack=10-1 이면 그 렉만.
//  기본 : 박스 QR 라벨 (A4 5×8)
//  ?kind=card : 현황표 카드 (A6, A4 가로 2×2) — 자재 1개당 1장, 수량은 빈칸(손으로 기입)
// QR = 운영 도메인의 /rack-map 딥링크 → 폰 카메라 / 앱 상단 'QR 스캔'으로 박스 팝업 열림
const ORIGIN = process.env.APP_URL || 'https://amwarehouse.vercel.app'

type SP = Promise<{ [key: string]: string | string[] | undefined }>
type Row = {
  rack_no: string; shelf: string | null; box_no: string
  item_name: string | null; category_large: string | null; category_mid: string | null; erp_code: string | null
}

const cmp = (a: string | null, b: string | null) =>
  String(a ?? '').localeCompare(String(b ?? ''), 'ko', { numeric: true })
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)
const qrSvg = (r: { rack_no: string; shelf: string | null; box_no: string }) => {
  const p = new URLSearchParams({ rack: r.rack_no, ...(r.shelf ? { shelf: r.shelf } : {}), box: r.box_no })
  return QRCode.toString(`${ORIGIN}/rack-map?${p}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
}

export default async function RackLabelsPage({ searchParams }: { searchParams: SP }) {
  const session = await getSession()
  const u = session.user
  const center = u ? (u.assigned_center ?? u.center) : ''
  // 수정 권한과 동일: 관리자 / 자재센터 직원(게스트 제외)
  if (!u || !(u.role === 'admin' || (center === '자재센터' && u.role !== 'guest'))) redirect('/rack-map')

  const sp = await searchParams
  const rack = one(sp.rack)?.trim() || null
  const kind = one(sp.kind) === 'card' ? 'card' : 'label'

  const { data, error } = await supabase.from('warehouse')
    .select('rack_no, shelf, box_no, item_name, category_large, category_mid, erp_code')
    .eq('location', '자재센터').not('rack_no', 'is', null).not('box_no', 'is', null)
  if (error) return <div className="p-6 text-[13px] text-[#D60051]">불러오기 실패: {error.message}</div>

  // 빈 문자열 위치(미지정 자재)는 제외
  const all = ((data ?? []) as Row[])
    .filter(r => r.rack_no.trim() && String(r.box_no).trim())
    .map(r => ({ ...r, shelf: r.shelf?.trim() || null, box_no: String(r.box_no).trim() }))
    .sort((a, b) => cmp(a.rack_no, b.rack_no) || cmp(a.shelf, b.shelf) || cmp(a.box_no, b.box_no) || cmp(a.item_name, b.item_name))
  const racks = [...new Set(all.map(r => r.rack_no))]
  const rows = rack ? all.filter(r => r.rack_no === rack) : all

  const href = (k: string, rk: string | null) => {
    const p = new URLSearchParams({ ...(rk ? { rack: rk } : {}), ...(k === 'card' ? { kind: 'card' } : {}) })
    return `/rack-labels${p.size ? `?${p}` : ''}`
  }
  const tab = (k: string, label: string) => (
    <a href={href(k, rack)} className={`h-8 px-3 inline-flex items-center text-[12px] rounded-md border ${kind === k ? 'border-[#D60051] bg-[#FCEEF3] text-[#D60051] font-semibold' : 'border-[#E3E1DE] text-[#2F3941]'}`}>{label}</a>
  )

  let body: React.ReactNode
  let count: string
  if (kind === 'card') {
    const cards = await Promise.all(rows.map(async r => ({ ...r, svg: await qrSvg(r) })))
    const sheets: (typeof cards)[] = []
    for (let i = 0; i < cards.length; i += 4) sheets.push(cards.slice(i, i + 4))
    count = `자재 ${cards.length}개 · A4 ${sheets.length}장 (A4 가로 · 실제 크기 100%로 인쇄 → 점선대로 4등분)`
    body = sheets.map((s, i) => (
      <div key={i} className="sheet">
        {s.map((c, j) => <StatusCard key={j} c={c} />)}
      </div>
    ))
  } else {
    // 좌표 dedupe (한 박스에 여러 품목 → 라벨 1장)
    const seen = new Map<string, Row>()
    for (const r of rows) {
      const k = `${r.rack_no}|${r.shelf ?? ''}|${r.box_no}`
      if (!seen.has(k)) seen.set(k, r)
    }
    const labels = await Promise.all([...seen.values()].map(async b => ({ ...b, svg: await qrSvg(b) })))
    count = `${labels.length}개 박스 · A4 한 장 40개(5×8) · 잘라서 박스 정면에 부착`
    // 라벨 1칸 ≈ 38×34mm (글자 위 + QR 22mm 아래), A4 5열×8줄 = 40개
    body = (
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
    )
  }

  return (
    <main className={`min-h-screen p-6 print:p-0 print:bg-white ${kind === 'card' ? 'bg-[#F4F3F1]' : 'bg-white'}`}>
      <style>{kind === 'card' ? CARD_CSS : '@page { size: A4; margin: 8mm } .qr svg { width: 100%; height: 100% }'}</style>
      <div className="flex items-start justify-between gap-3 mb-5 print:hidden">
        <div>
          <h1 className="text-[18px] font-bold text-[#111111]">자재센터 {kind === 'card' ? '현황표 카드' : '박스 QR 라벨'}{rack ? ` · 랙 ${rack}` : ''}</h1>
          <p className="text-[12px] text-[#5A666F] mt-0.5">{rows.length === 0 ? '' : count}</p>
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
            {tab('label', '박스 QR 라벨')}
            {tab('card', '현황표 카드 (A6)')}
            <form method="get" className="flex items-center gap-1.5 ml-2">
              {kind === 'card' && <input type="hidden" name="kind" value="card" />}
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

      {rows.length === 0
        ? <p className="text-[13px] text-[#8A949C]">박스 번호가 등록된 자재가 없습니다.</p>
        : body}
    </main>
  )
}

// 현황표 카드 1장 (A6 칸 안 사방 6mm 여백). 흑백 인쇄 기준: 항목칸 회색, 버스=검정 반전 / 택시=굵은 테두리
function StatusCard({ c }: { c: Row & { svg: string } }) {
  const name = c.item_name ?? ''
  const nameSize = name.length <= 12 ? '19pt' : name.length <= 20 ? '15pt' : name.length <= 32 ? '13pt' : '11pt'
  const cat = c.category_large === '버스' ? 'bus' : c.category_large === '택시' ? 'taxi' : ''
  return (
    <div className="cell">
      <div className="card">
        <div className="head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/atec_logo_full.png" alt="ATEC 에이텍모빌리티" />
          <span>자재창고 현황표</span>
        </div>
        <div className="body">
          <table>
            <colgroup><col style={{ width: '19%' }} /><col style={{ width: '25%' }} /><col style={{ width: '16%' }} /><col style={{ width: '17%' }} /><col style={{ width: '23%' }} /></colgroup>
            <tbody>
              <tr className="s"><th>렉No</th><td className="v">{c.rack_no}</td><th>BOX</th><td className="v">{c.box_no}</td><td className={`big ${cat}`}>{c.category_large}</td></tr>
              <tr className="s"><th>분류</th><td className="v2">{c.category_mid}</td><th>ERP</th><td colSpan={2} className="erp">{c.erp_code}</td></tr>
              <tr className="t"><th>자재명</th><td colSpan={4} className="name" style={{ fontSize: nameSize }}>{name}</td></tr>
              <tr className="t"><th>수량</th><td colSpan={4} /></tr>
            </tbody>
          </table>
          <div className="qrcol">
            <div className="qr" dangerouslySetInnerHTML={{ __html: c.svg }} />
            <div className="cap"><b>렉{c.rack_no}{c.shelf ? `-${c.shelf}단` : ''}</b><br />BOX {c.box_no}</div>
          </div>
        </div>
      </div>
    </div>
  )
}

// A4 가로 한 장 = A6 2×2. 칸마다 자기 재단선(점선) → 배율이 바뀌어도 선과 카드 사이 여백이 사방 같음
const CARD_CSS = `
@page { size: A4 landscape; margin: 0 }
.sheet { width:297mm; height:210mm; display:grid; grid-template-columns:148.5mm 148.5mm; grid-template-rows:105mm 105mm;
  background:#fff; color:#000; margin:0 auto 6mm; box-shadow:0 1px 4px rgba(0,0,0,.15); -webkit-print-color-adjust:exact; print-color-adjust:exact }
@media print { .sheet { margin:0; box-shadow:none; break-after:page } .sheet:last-child { break-after:auto } }
.sheet *, .sheet *::before, .sheet *::after { box-sizing:border-box }
.cell { padding:6mm; display:flex; outline:0.25mm dashed #9A9A9A; outline-offset:-0.125mm }
.card { flex:1; display:flex; flex-direction:column; border:0.7mm solid #000; border-radius:1.2mm; overflow:hidden }
.head { height:9mm; flex:none; display:flex; align-items:center; justify-content:space-between; padding:0 3mm; border-bottom:0.7mm solid #000 }
.head img { height:3.6mm; width:auto; display:block; filter:grayscale(1) } .head span { font-size:9.5pt; font-weight:700; line-height:1 }
.body { flex:1; display:flex; min-height:0 }
.card table { flex:1; border-collapse:collapse; table-layout:fixed }
.card th, .card td { border:0.5mm solid #000; text-align:center; vertical-align:middle; padding:0 2mm; overflow:hidden; line-height:1.2 }
.card tr:first-child > * { border-top:0 } .card tr > :first-child { border-left:0 } .card tr:last-child > * { border-bottom:0 }
.card th { font-size:11pt; font-weight:800; background:#D0D0D0 }
.card tr.s { height:15mm } .card tr.t { height:25.5mm }
.card .v { font-size:17pt; font-weight:800 } .card .v2 { font-size:12pt; font-weight:700 }
.card .big { font-size:17pt; font-weight:800 } .card .big.bus { background:#111; color:#fff } .card .big.taxi { box-shadow:inset 0 0 0 0.8mm #000 }
.card .erp { font-size:11pt; font-weight:600; font-family:Consolas, monospace }
.card .name { font-weight:700; word-break:keep-all }
.qrcol { width:30mm; flex:none; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:2.5mm; border-left:0.5mm solid #000 }
.qrcol .qr { width:24mm; height:24mm } .qrcol .qr svg { width:100%; height:100%; display:block }
.qrcol .cap { font-size:8.5pt; text-align:center; line-height:1.35 }
`
