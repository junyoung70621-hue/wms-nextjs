'use client'

import { useMemo, useState } from 'react'
import QRCode from 'qrcode'
import PrintButton from '../rack-labels/PrintButton'
import { DEFAULT_TEMPLATE, TEMPLATE_DB_MSG, type CardTemplate, type CardLabels } from '@/lib/statusCard'

export type Card = {
  id: number; rack_no: string | null; shelf: string | null; box_no: string | null
  item_name: string | null; category_large: string | null; category_mid: string | null; erp_code: string | null
  svg: string | null
}

const LABEL_KEYS: [keyof CardLabels, string][] = [
  ['rack', '렉No 칸'], ['box', 'BOX 칸'], ['mid', '분류 칸'], ['erp', 'ERP 칸'], ['name', '자재명 칸'], ['qty', '수량 칸'],
]
const input = 'h-8 px-2 text-[12px] rounded-md border border-[#E3E1DE] bg-white'
const btn = 'h-8 px-3 text-[12px] rounded-md border'

export default function StatusCards({ center, rack, racks, hasIds, cards, template, dbReady, canEdit, origin }: {
  center: string; rack: string | null; racks: string[]; hasIds: boolean; cards: Card[]
  template: CardTemplate; dbReady: boolean; canEdit: boolean; origin: string
}) {
  // 인쇄할 카드: 처음엔 A4 한 장(4칸). 재고현황에서 골라 온 자재면 그것 전부
  const [sel, setSel] = useState<number[]>(() => cards.slice(0, hasIds ? cards.length : 4).map(c => c.id))
  const [custom, setCustom] = useState<Card[]>([])
  const [pick, setPick] = useState(false)
  const [q, setQ] = useState('')
  const [f, setF] = useState({ rack: '', shelf: '', box: '', name: '' })
  const [err, setErr] = useState('')
  const byId = useMemo(() => new Map(cards.map(c => [c.id, c])), [cards])
  const shown = [...sel.map(id => byId.get(id)).filter((c): c is Card => !!c), ...custom]
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    return t ? cards.filter(c => [c.item_name, c.erp_code, c.rack_no, c.box_no].some(v => (v ?? '').toLowerCase().includes(t))) : cards
  }, [cards, q])
  const toggle = (id: number) => setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id])

  async function addCustom() {
    const r = f.rack.trim() || null, sh = f.shelf.trim() || null, b = f.box.trim() || null
    if (!r && !f.name.trim()) { setErr('렉 또는 자재명 중 하나는 넣어 주세요'); return }
    let svg: string | null = null
    if (r && b) {
      const p = new URLSearchParams({ rack: r, ...(sh ? { shelf: sh } : {}), box: b })
      svg = await QRCode.toString(`${origin}/rack-map?${p}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
    }
    setCustom(c => [...c, { id: -Date.now(), rack_no: r, shelf: sh, box_no: b, item_name: f.name.trim() || null, category_large: null, category_mid: null, erp_code: null, svg }])
    setF({ rack: f.rack, shelf: f.shelf, box: '', name: '' }); setErr('')
  }

  const [tpl, setTpl] = useState(template)
  const [editing, setEditing] = useState(false)
  const [panel, setPanel] = useState(false)
  const [msg, setMsg] = useState('')
  const [saving, setSaving] = useState(false)

  const sheets: Card[][] = []
  for (let i = 0; i < shown.length; i += 4) sheets.push(shown.slice(i, i + 4))
  const setLabel = (k: keyof CardLabels, v: string) => setTpl(t => ({ ...t, labels: { ...t.labels, [k]: v } }))

  async function save() {
    setSaving(true); setMsg('')
    try {
      const res = await fetch('/api/status-card-template', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ center, settings: tpl }),
      })
      const j = await res.json().catch(() => ({}))
      setMsg(res.ok ? `${center} 양식을 저장했습니다` : j.error ?? '저장 실패')
    } finally { setSaving(false) }
  }

  return (
    <main className="min-h-screen bg-[#F4F3F1] p-6 print:p-0 print:bg-white">
      <style>{CARD_CSS}</style>
      <div className="flex items-start justify-between gap-3 mb-4 print:hidden">
        <div>
          <h1 className="text-[18px] font-bold text-[#111111]">{center} 현황표 카드{rack ? ` · 랙 ${rack}` : ''}{hasIds ? ' · 선택 자재' : ''}</h1>
          <p className="text-[12px] text-[#5A666F] mt-0.5">
            인쇄할 카드 {shown.length}장 · A4 {sheets.length}장 (목록 {cards.length}개 중) — A4 가로 · <b>실제 크기(100%)</b>로 인쇄 → 점선대로 4등분
          </p>
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
            <button onClick={() => setPick(p => !p)}
              className={`${btn} ${pick ? 'border-[#D60051] bg-[#FCEEF3] text-[#D60051] font-semibold' : 'border-[#E3E1DE] bg-white text-[#2F3941]'}`}>
              카드 고르기·직접 만들기
            </button>
            <button onClick={() => setEditing(e => !e)}
              className={`${btn} ${editing ? 'border-[#D60051] bg-[#FCEEF3] text-[#D60051] font-semibold' : 'border-[#E3E1DE] bg-white text-[#2F3941]'}`}>
              {editing ? '글자 수정 중 (끝내기)' : '카드 글자 수정'}
            </button>
            <button onClick={() => setPanel(p => !p)}
              className={`${btn} ${panel ? 'border-[#D60051] bg-[#FCEEF3] text-[#D60051] font-semibold' : 'border-[#E3E1DE] bg-white text-[#2F3941]'}`}>
              양식 설정
            </button>
            {racks.length > 0 && !hasIds && (
              <form method="get" className="flex items-center gap-1.5 ml-2">
                <input type="hidden" name="center" value={center} />
                <select name="rack" defaultValue={rack ?? ''} className={input}>
                  <option value="">전체 렉</option>
                  {racks.map(r => <option key={r} value={r}>렉 {r}</option>)}
                </select>
                <button className={`${btn} border-[#E3E1DE] bg-white text-[#2F3941]`}>보기</button>
              </form>
            )}
          </div>
          <details className="mt-2 max-w-[640px] text-[12px] text-[#2F3941]">
            <summary className="cursor-pointer font-semibold text-[#111111]">사용 방법</summary>
            <ol className="mt-1.5 list-decimal space-y-1 pl-5 leading-relaxed">
              <li>처음엔 A4 한 장(카드 4장)만 보입니다. 필요한 만큼만 인쇄하세요.</li>
              <li><b>카드 고르기·직접 만들기</b>: 목록에서 자재를 눌러 넣고 빼고, 렉으로 좁히려면 오른쪽 렉 선택 후 [보기].</li>
              <li>목록에 없는 박스는 <b>직접 만들기</b>에 렉·선반·박스(·자재명)를 넣고 [추가]. 렉과 박스가 있으면 QR도 생깁니다.</li>
              <li><b>카드 글자 수정</b>을 켜면 칸을 눌러 글자를 바로 고칠 수 있습니다 (이번 인쇄에만, 재고 데이터는 그대로).</li>
              <li>제목·칸 이름·QR 표시는 <b>양식 설정</b>에서 바꾸고 저장하면 이 센터 기본 양식이 됩니다.</li>
              <li>[인쇄] → 용지 A4 가로, 배율 <b>실제 크기(100%)</b> → 점선대로 잘라 사용. QR은 폰 카메라로 찍으면 자재창고지도의 그 박스가 열립니다.</li>
            </ol>
          </details>
          {editing && (
            <p className="text-[12px] text-[#D60051] mt-2">칸을 눌러 글자를 고치세요. 이번 인쇄에만 적용되고 재고 데이터는 바뀌지 않습니다 (새로고침하면 원래대로).</p>
          )}
        </div>
        <PrintButton />
      </div>

      {panel && (
        <div className="print:hidden mb-4 max-w-[297mm] mx-auto bg-white border border-[#E3E1DE] rounded-[4px] p-4">
          <div className="text-[13px] font-bold text-[#111111] mb-3">{center} 양식 설정</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <label className="col-span-2 text-[11px] text-[#5A666F]">카드 제목
              <input value={tpl.title} maxLength={30} onChange={e => setTpl(t => ({ ...t, title: e.target.value }))} className={`${input} w-full mt-1`} />
            </label>
            {LABEL_KEYS.map(([k, label]) => (
              <label key={k} className="text-[11px] text-[#5A666F]">{label}
                <input value={tpl.labels[k]} maxLength={30} onChange={e => setLabel(k, e.target.value)} className={`${input} w-full mt-1`} />
              </label>
            ))}
            <label className="col-span-2 flex items-center gap-2 text-[12px] text-[#2F3941] mt-4">
              <input type="checkbox" checked={tpl.showQr} onChange={e => setTpl(t => ({ ...t, showQr: e.target.checked }))} />
              QR 표시 (렉·박스가 등록된 자재만 QR이 생깁니다)
            </label>
          </div>
          <div className="flex items-center gap-2 mt-4">
            {canEdit && (
              <button onClick={save} disabled={saving || !dbReady}
                className="h-8 px-4 rounded-[4px] bg-[#D60051] text-white text-[12px] font-bold disabled:opacity-50">
                {saving ? '저장 중…' : `${center} 양식으로 저장`}
              </button>
            )}
            <button onClick={() => setTpl(DEFAULT_TEMPLATE)} className={`${btn} border-[#E3E1DE] bg-white text-[#2F3941]`}>기본값으로</button>
            <span className="text-[12px] text-[#5A666F]">
              {msg || (!dbReady ? TEMPLATE_DB_MSG : canEdit ? '저장하면 다음 인쇄부터 이 센터 기본 양식이 됩니다' : '이 센터 양식 저장 권한이 없어 이번 인쇄에만 적용됩니다')}
            </span>
          </div>
        </div>
      )}

      {pick && (
        <div className="print:hidden mb-4 max-w-[297mm] mx-auto bg-white border border-[#E3E1DE] rounded-[4px] p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#2F3941]">
            <b className="text-[13px] text-[#111111]">카드 고르기</b>
            <span>{sel.length}개 선택</span>
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="자재명·ERP·렉·박스 검색" className={`${input} w-56`} aria-label="자재 검색" />
            <button onClick={() => setSel(s => [...new Set([...s, ...list.map(c => c.id)])])} className={`${btn} border-[#E3E1DE] bg-white`}>보이는 것 모두 넣기 ({list.length})</button>
            <button onClick={() => setSel([])} className={`${btn} border-[#E3E1DE] bg-white`}>모두 빼기</button>
          </div>
          <div className="max-h-64 overflow-y-auto rounded border border-[#F1F1F0]">
            {list.length === 0 ? <p className="p-3 text-[12px] text-[#8A949C]">찾는 자재가 없습니다.</p> : list.map(c => (
              <label key={c.id} className="flex items-center gap-2 px-2 py-1 text-[12px] border-b border-[#F6F6F7] hover:bg-[#FCEEF3] cursor-pointer">
                <input type="checkbox" checked={sel.includes(c.id)} onChange={() => toggle(c.id)} />
                <span className="w-28 shrink-0 text-[#5A666F]">{c.rack_no ? `렉${c.rack_no}${c.shelf ? `-${c.shelf}` : ''}${c.box_no ? ` BOX${c.box_no}` : ''}` : '위치 없음'}</span>
                <span className="font-semibold text-[#111111]">{c.item_name}</span>
                <span className="ml-auto font-mono text-[#8A949C]">{c.erp_code}</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[#2F3941]">
            <b className="text-[13px] text-[#111111] mr-1">직접 만들기</b>
            <input placeholder="렉 (예: 10-1)" value={f.rack} onChange={e => setF({ ...f, rack: e.target.value })} className={`${input} w-28`} aria-label="렉" />
            <input placeholder="선반" value={f.shelf} onChange={e => setF({ ...f, shelf: e.target.value })} className={`${input} w-20`} aria-label="선반" />
            <input placeholder="박스" value={f.box} onChange={e => setF({ ...f, box: e.target.value })} className={`${input} w-20`} aria-label="박스" />
            <input placeholder="자재명 (선택)" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} className={`${input} w-56`} aria-label="자재명"
              onKeyDown={e => { if (e.key === 'Enter') addCustom() }} />
            <button onClick={addCustom} className={`${btn} border-[#D60051] bg-white text-[#D60051] font-semibold`}>추가</button>
            {custom.length > 0 && <button onClick={() => setCustom([])} className={`${btn} border-[#E3E1DE] bg-white`}>직접 만든 카드 지우기 ({custom.length})</button>}
            {err && <span role="alert" className="text-[#D60051]">{err}</span>}
          </div>
        </div>
      )}

      {shown.length === 0
        ? <p className="text-[13px] text-[#8A949C]">인쇄할 카드가 없습니다. [카드 고르기·직접 만들기]에서 넣어 주세요.</p>
        : sheets.map((s, i) => (
          <div key={i} className={`sheet${editing ? ' editing' : ''}`}>
            {s.map(c => <StatusCard key={c.id} c={c} tpl={tpl} editing={editing} />)}
          </div>
        ))}
    </main>
  )
}

// 카드 1장 (A6 칸 안 사방 6mm 여백). 흑백 인쇄 기준: 항목칸 회색, 버스=검정 반전 / 택시=굵은 테두리
function StatusCard({ c, tpl, editing }: { c: Card; tpl: CardTemplate; editing: boolean }) {
  const name = c.item_name ?? ''
  const nameSize = name.length <= 12 ? '19pt' : name.length <= 20 ? '15pt' : name.length <= 32 ? '13pt' : '11pt'
  const cat = c.category_large === '버스' ? 'bus' : c.category_large === '택시' ? 'taxi' : ''
  const ed = { contentEditable: editing, suppressContentEditableWarning: true }
  const L = tpl.labels
  const qr = tpl.showQr && c.svg
  return (
    <div className="cell">
      <div className="card">
        <div className="head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/atec_logo_full.png" alt="ATEC 에이텍모빌리티" />
          <span>{tpl.title}</span>
        </div>
        <div className="body">
          <table>
            <colgroup><col style={{ width: '19%' }} /><col style={{ width: '25%' }} /><col style={{ width: '16%' }} /><col style={{ width: '17%' }} /><col style={{ width: '23%' }} /></colgroup>
            <tbody>
              <tr className="s"><th>{L.rack}</th><td className="v" {...ed}>{c.rack_no}</td><th>{L.box}</th><td className="v" {...ed}>{c.box_no}</td><td className={`big ${cat}`} {...ed}>{c.category_large}</td></tr>
              <tr className="s"><th>{L.mid}</th><td className="v2" {...ed}>{c.category_mid}</td><th>{L.erp}</th><td colSpan={2} className="erp" {...ed}>{c.erp_code}</td></tr>
              <tr className="t"><th>{L.name}</th><td colSpan={4} className="name" style={{ fontSize: nameSize }} {...ed}>{name}</td></tr>
              <tr className="t"><th>{L.qty}</th><td colSpan={4} className="qty" {...ed} /></tr>
            </tbody>
          </table>
          {qr && (
            <div className="qrcol">
              <div className="qr" dangerouslySetInnerHTML={{ __html: c.svg! }} />
              <div className="cap"><b>렉{c.rack_no}{c.shelf ? `-${c.shelf}단` : ''}</b><br />BOX {c.box_no}</div>
            </div>
          )}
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
.card .name { font-weight:700; word-break:keep-all } .card .qty { font-size:20pt; font-weight:800 }
.qrcol { width:30mm; flex:none; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:2.5mm; border-left:0.5mm solid #000 }
.qrcol .qr { width:24mm; height:24mm } .qrcol .qr svg { width:100%; height:100%; display:block }
.qrcol .cap { font-size:8.5pt; text-align:center; line-height:1.35 }
@media screen { .sheet.editing td[contenteditable="true"] { cursor:text; box-shadow:inset 0 0 0 1px #F4A3BF }
  .sheet.editing td[contenteditable="true"]:focus { outline:none; box-shadow:inset 0 0 0 2px #D60051 } }
`
