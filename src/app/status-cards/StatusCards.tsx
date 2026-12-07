'use client'

import { useState } from 'react'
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

export default function StatusCards({ center, rack, racks, hasIds, cards, template, dbReady, canEdit }: {
  center: string; rack: string | null; racks: string[]; hasIds: boolean; cards: Card[]
  template: CardTemplate; dbReady: boolean; canEdit: boolean
}) {
  const [tpl, setTpl] = useState(template)
  const [editing, setEditing] = useState(false)
  const [panel, setPanel] = useState(false)
  const [msg, setMsg] = useState('')
  const [saving, setSaving] = useState(false)

  const sheets: Card[][] = []
  for (let i = 0; i < cards.length; i += 4) sheets.push(cards.slice(i, i + 4))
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
            자재 {cards.length}개 · A4 {sheets.length}장 — A4 가로 · <b>실제 크기(100%)</b>로 인쇄 → 점선대로 4등분
          </p>
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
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

      {cards.length === 0
        ? <p className="text-[13px] text-[#8A949C]">인쇄할 자재가 없습니다.</p>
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
