'use client'

import { useMemo, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { Star } from 'lucide-react'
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

// 자재 찾기 (자재명·ERP·렉·박스·분류, 공백 무시)
const matches = (c: Card, t: string) => [c.item_name, c.erp_code, c.rack_no && `렉${c.rack_no}`, c.box_no && `box${c.box_no}`, c.category_mid]
  .some(v => (v ?? '').toLowerCase().replace(/\s/g, '').includes(t))
const norm = (q: string) => q.trim().toLowerCase().replace(/\s/g, '')
const where = (c: Card) => (c.rack_no ? `렉${c.rack_no}${c.shelf ? `-${c.shelf}단` : ''}${c.box_no ? ` BOX${c.box_no}` : ''}` : '위치 없음')

export default function StatusCards({ center, rack, racks, hasIds, cards, startIds, marks, template, dbReady, canEdit, origin }: {
  center: string; rack: string | null; racks: string[]; hasIds: boolean; cards: Card[]; startIds: number[]; marks: number[]
  template: CardTemplate; dbReady: boolean; canEdit: boolean; origin: string
}) {
  // 칸 = A4 한 장에 4칸. 처음엔 빈 4칸 → 빈 칸 눌러 자재를 넣음. 재고현황에서 골라 왔거나 렉을 정해 왔으면 그 자재로 채워 시작
  const [slots, setSlots] = useState<(Card | null)[]>(() => {
    const s = new Set(startIds)
    const start: (Card | null)[] = cards.filter(c => s.has(c.id))
    while (start.length === 0 || start.length % 4) start.push(null)
    return start
  })
  // 표시(북마크): 폰으로 다시 뽑을 자재를 표시 → 나중에 한꺼번에 카드에 넣어 인쇄. 서버 저장이라 기기 달라도 유지
  const [marked, setMarked] = useState(() => new Set(marks))
  const [markOpen, setMarkOpen] = useState(false)
  const markedCards = cards.filter(c => marked.has(c.id))
  // 빠르게 연달아 눌러도 서버 읽고-쓰기가 겹치지 않게 한 줄로 보냄. 화면은 바로 반영, 서버 값은 줄이 빌 때만 덮어씀
  const queue = useRef(Promise.resolve())
  const pending = useRef(0)
  function mark(body: { add?: number[]; remove?: number[]; clear?: true }) {
    setMarked(s => {
      const t = new Set(body.clear ? [] : s)
      body.add?.forEach(i => t.add(i)); body.remove?.forEach(i => t.delete(i))
      return t
    })
    pending.current++
    queue.current = queue.current.then(async () => {
      const res = await fetch('/api/status-card-marks', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ center, ...body }),
      }).catch(() => null)
      const j = await res?.json().catch(() => ({}))
      pending.current--
      if (!res?.ok) alert(j?.error ?? '표시 저장 실패 — 새로고침 후 다시 해 주세요')
      if (res?.ok && pending.current === 0) setMarked(new Set(j.ids))
    })
  }
  function fillMarked() {
    setSlots(s => {
      const have = new Set(s.flatMap(c => (c ? [c.id] : [])))
      const t = [...s]
      for (const c of markedCards.filter(c => !have.has(c.id))) {
        const i = t.indexOf(null)
        if (i >= 0) t[i] = c; else t.push(c)
      }
      while (t.length % 4) t.push(null)
      return t
    })
    setMarkOpen(false)
  }
  const [picking, setPicking] = useState<number | null>(null)   // 채우는 중인 칸 번호
  const [tpl, setTpl] = useState(template)
  const [editing, setEditing] = useState(false)
  const [panel, setPanel] = useState(false)
  const [msg, setMsg] = useState('')
  const [saving, setSaving] = useState(false)

  const sheets: (Card | null)[][] = []
  for (let i = 0; i < slots.length; i += 4) sheets.push(slots.slice(i, i + 4))
  const filled = slots.filter(Boolean).length
  const printSheets = sheets.filter(s => s.some(Boolean)).length
  const setSlot = (i: number, c: Card | null) => setSlots(s => s.map((x, k) => (k === i ? c : x)))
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

  const tab = (on: boolean) => `${btn} ${on ? 'border-[#D60051] bg-[#FCEEF3] text-[#D60051] font-semibold' : 'border-[#E3E1DE] bg-white text-[#2F3941]'}`
  return (
    <main className="min-h-screen bg-[#F4F3F1] p-6 print:p-0 print:bg-white">
      <style>{CARD_CSS}</style>
      <div className="flex items-start justify-between gap-3 mb-4 print:hidden max-w-[297mm] mx-auto">
        <div>
          <h1 className="text-[18px] font-bold text-[#111111]">{center} 현황표 카드{rack ? ` · 랙 ${rack}` : ''}{hasIds ? ' · 선택 자재' : ''}</h1>
          <p className="text-[13px] text-[#2F3941] mt-1">
            <b>빈 칸을 눌러 자재를 넣으세요.</b> 카드 {filled}장 · 인쇄 A4 {printSheets}장 (가로, <b>실제 크기 100%</b>) → 점선대로 4등분
          </p>
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
            {(canEdit || markedCards.length > 0) && (
              <button onClick={() => setMarkOpen(o => !o)} className={`${tab(markOpen)} inline-flex items-center gap-1`}>
                <Star size={13} fill={markedCards.length ? 'currentColor' : 'none'} /> 표시 {markedCards.length}
              </button>
            )}
            <button onClick={() => setSlots(s => [...s, null, null, null, null])} className={tab(false)}>+ 한 장 더 (4칸)</button>
            <button onClick={() => setEditing(e => !e)} className={tab(editing)}>{editing ? '글자 수정 중 (끝내기)' : '카드 글자 수정'}</button>
            <button onClick={() => setPanel(p => !p)} className={tab(panel)}>양식 설정</button>
            {racks.length > 0 && !hasIds && (
              <form method="get" className="flex items-center gap-1.5 ml-2">
                <input type="hidden" name="center" value={center} />
                <select name="rack" defaultValue={rack ?? ''} className={input} aria-label="렉">
                  <option value="">렉 한꺼번에 넣기…</option>
                  {racks.map(r => <option key={r} value={r}>렉 {r} 전부</option>)}
                </select>
                <button className={tab(false)}>넣기</button>
              </form>
            )}
          </div>
          <details className="mt-2 max-w-[640px] text-[12px] text-[#2F3941]">
            <summary className="cursor-pointer font-semibold text-[#111111]">사용 방법</summary>
            <ol className="mt-1.5 list-decimal space-y-1 pl-5 leading-relaxed">
              <li>A4 한 장에 카드 4칸이 있습니다. <b>빈 칸을 누르고</b> 자재명·ERP·렉·박스로 찾아 고르면 그 칸에 들어갑니다.</li>
              <li>목록에 없는 박스는 같은 창의 <b>직접 입력</b>에 렉·선반·박스·구분·분류·ERP·자재명을 넣으세요. 렉과 박스가 있으면 QR도 생깁니다.</li>
              <li><b>표시</b>: 품명·분류를 바꿔 다시 뽑을 자재를 폰에서 별표로 표시해 두면, 나중에 PC에서 <b>표시한 자재 카드에 넣기</b>로 한꺼번에 인쇄합니다. 인쇄 후엔 <b>표시 모두 지우기</b>.</li>
              <li>카드를 빼려면 카드 오른쪽 위 <b>×</b>. 더 필요하면 <b>+ 한 장 더</b>. 렉 하나를 통째로 뽑으려면 <b>렉 한꺼번에 넣기</b>.</li>
              <li><b>카드 글자 수정</b>을 켜면 칸을 눌러 글자를 바로 고칠 수 있습니다 (이번 인쇄에만, 재고 데이터는 그대로).</li>
              <li>제목·칸 이름·QR 표시는 <b>양식 설정</b>에서 바꾸고 저장하면 이 센터 기본 양식이 됩니다.</li>
              <li>[인쇄] → A4 가로, 배율 <b>실제 크기(100%)</b>. 빈 칸은 인쇄되지 않고, 다 빈 장은 통째로 빠집니다. QR은 폰 카메라로 찍으면 자재창고지도의 그 박스가 열립니다.</li>
            </ol>
          </details>
          {editing && (
            <p className="text-[12px] text-[#D60051] mt-2">칸을 눌러 글자를 고치세요. 이번 인쇄에만 적용되고 재고 데이터는 바뀌지 않습니다 (새로고침하면 원래대로).</p>
          )}
        </div>
        <PrintButton />
      </div>

      {markOpen && (
        <MarkPanel cards={cards} marked={marked} markedCards={markedCards} canEdit={canEdit}
          onToggle={c => mark(marked.has(c.id) ? { remove: [c.id] } : { add: [c.id] })}
          onFill={fillMarked}
          onClear={() => { if (confirm(`표시 ${markedCards.length}개를 모두 지울까요?`)) mark({ clear: true }) }} />
      )}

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

      {sheets.map((s, si) => (
        <div key={si} className={`sheet${editing ? ' editing' : ''}${s.some(Boolean) ? '' : ' empty'}`}>
          {s.map((c, k) => {
            const i = si * 4 + k
            return c ? (
              <div key={i} className="slot">
                <StatusCard c={c} tpl={tpl} editing={editing} />
                <button type="button" onClick={() => setSlot(i, null)} aria-label="이 칸 비우기" title="이 칸 비우기"
                  className="x print:hidden">×</button>
              </div>
            ) : (
              <button type="button" key={i} onClick={() => setPicking(i)} className="cell blank">
                <span>+ 눌러서 자재 넣기</span>
              </button>
            )
          })}
        </div>
      ))}
      {sheets.length > 1 && (
        <div className="print:hidden max-w-[297mm] mx-auto text-right">
          <button onClick={() => setSlots(s => { const t = [...s]; while (t.length > 4 && t.slice(-4).every(x => !x)) t.splice(-4); return t })}
            className={`${btn} border-[#E3E1DE] bg-white text-[#2F3941]`}>뒤쪽 빈 장 지우기</button>
        </div>
      )}
      {picking !== null && (
        <Picker cards={cards} origin={origin} onClose={() => setPicking(null)}
          onPick={c => { setSlot(picking, c); setPicking(null) }} />
      )}
    </main>
  )
}

// 빈 칸 눌렀을 때: 자재 찾기 + 목록에 없으면 직접 입력
function Picker({ cards, origin, onPick, onClose }: { cards: Card[]; origin: string; onPick: (c: Card) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [f, setF] = useState({ rack: '', shelf: '', box: '', name: '', large: '', mid: '', erp: '' })
  const [err, setErr] = useState('')
  const list = useMemo(() => {
    const t = norm(q)
    return (t ? cards.filter(c => matches(c, t)) : cards).slice(0, 50)
  }, [cards, q])

  async function custom() {
    const r = f.rack.trim() || null, sh = f.shelf.trim() || null, b = f.box.trim() || null
    if (!r && !f.name.trim()) { setErr('렉 또는 자재명 중 하나는 넣어 주세요'); return }
    let svg: string | null = null
    if (r && b) {
      const p = new URLSearchParams({ rack: r, ...(sh ? { shelf: sh } : {}), box: b })
      svg = await QRCode.toString(`${origin}/rack-map?${p}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
    }
    onPick({ id: -Date.now(), rack_no: r, shelf: sh, box_no: b, item_name: f.name.trim() || null, category_large: f.large.trim() || null, category_mid: f.mid.trim() || null, erp_code: f.erp.trim() || null, svg })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-6 pt-[10vh] print:hidden" role="dialog" aria-modal="true" aria-label="자재 넣기"
      onClick={onClose} onKeyDown={e => { if (e.key === 'Escape') onClose() }}>
      <div className="w-full max-w-[560px] rounded-md bg-white p-4 shadow-lg space-y-3" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <b className="text-[14px] text-[#111111]">이 칸에 넣을 자재</b>
          <button onClick={onClose} aria-label="닫기" className="text-[18px] leading-none text-[#8A949C] hover:text-[#111111]">×</button>
        </div>
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="자재명·ERP·렉·박스로 찾기 (예: 루프, 렉10-1)"
          className={`${input} h-9 w-full text-[13px]`} aria-label="자재 찾기"
          onKeyDown={e => { if (e.key === 'Enter' && list[0]) onPick(list[0]) }} />
        <div className="max-h-[40vh] overflow-y-auto rounded border border-[#F1F1F0]">
          {list.length === 0 ? <p className="p-3 text-[12px] text-[#8A949C]">찾는 자재가 없습니다. 아래 직접 입력을 써 주세요.</p> : list.map(c => (
            <button key={c.id} type="button" onClick={() => onPick(c)}
              className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] border-b border-[#F6F6F7] hover:bg-[#FCEEF3] focus-visible:bg-[#FCEEF3] focus-visible:outline-none">
              <span className="font-semibold text-[#111111]">{c.item_name}</span>
              <span className="text-[#5A666F]">{where(c)}</span>
              <span className="ml-auto font-mono text-[#8A949C]">{c.erp_code}</span>
            </button>
          ))}
        </div>
        <div className="rounded border border-dashed border-[#E3E1DE] p-2.5 space-y-2">
          <div className="text-[12px] font-semibold text-[#2F3941]">목록에 없으면 직접 입력</div>
          <div className="flex flex-wrap gap-1.5">
            <input placeholder="렉 (예: 10-1)" value={f.rack} onChange={e => setF({ ...f, rack: e.target.value })} className={`${input} w-28`} aria-label="렉" />
            <input placeholder="선반" value={f.shelf} onChange={e => setF({ ...f, shelf: e.target.value })} className={`${input} w-16`} aria-label="선반" />
            <input placeholder="박스" value={f.box} onChange={e => setF({ ...f, box: e.target.value })} className={`${input} w-16`} aria-label="박스" />
            <input placeholder="구분 (버스·택시)" list="card-large" value={f.large} onChange={e => setF({ ...f, large: e.target.value })} className={`${input} w-32`} aria-label="구분" />
            <datalist id="card-large"><option value="버스" /><option value="택시" /></datalist>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <input placeholder="분류 (예: 단말기)" value={f.mid} onChange={e => setF({ ...f, mid: e.target.value })} className={`${input} w-32`} aria-label="분류" />
            <input placeholder="ERP 코드" value={f.erp} onChange={e => setF({ ...f, erp: e.target.value })} className={`${input} w-36 font-mono`} aria-label="ERP 코드" />
            <input placeholder="자재명" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} className={`${input} min-w-32 flex-1`} aria-label="자재명"
              onKeyDown={e => { if (e.key === 'Enter') custom() }} />
            <button onClick={custom} className="h-8 px-3 rounded-md bg-[#D60051] text-white text-[12px] font-bold hover:bg-[#A3003D]">넣기</button>
          </div>
          {err && <p role="alert" className="text-[12px] text-[#D60051]">{err}</p>}
        </div>
      </div>
    </div>
  )
}

// 표시 패널 (폰 기준): 찾아서 별표 → 표시 목록. 검색어 없으면 표시한 자재만 보여줌
function MarkPanel({ cards, marked, markedCards, canEdit, onToggle, onFill, onClear }: {
  cards: Card[]; marked: Set<number>; markedCards: Card[]; canEdit: boolean
  onToggle: (c: Card) => void; onFill: () => void; onClear: () => void
}) {
  const [q, setQ] = useState('')
  const t = norm(q)
  const list = t ? cards.filter(c => matches(c, t)).slice(0, 50) : markedCards
  return (
    <div className="print:hidden mb-4 max-w-[297mm] mx-auto bg-white border border-[#E3E1DE] rounded-[4px] p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <b className="text-[13px] text-[#111111] mr-auto">다시 뽑을 자재 표시 {markedCards.length}개</b>
        <button onClick={onFill} disabled={!markedCards.length}
          className="h-9 px-3 rounded-[4px] bg-[#D60051] text-white text-[12px] font-bold disabled:opacity-50">표시한 자재 카드에 넣기</button>
        {canEdit && (
          <button onClick={onClear} disabled={!markedCards.length}
            className={`${btn} h-9 border-[#E3E1DE] bg-white text-[#2F3941] disabled:opacity-50`}>표시 모두 지우기</button>
        )}
      </div>
      {canEdit && (
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="자재명·ERP·렉·박스로 찾기"
          className={`${input} h-10 w-full text-[14px]`} aria-label="표시할 자재 찾기" />
      )}
      <div className="max-h-[50vh] overflow-y-auto rounded border border-[#F1F1F0]">
        {list.length === 0 ? (
          <p className="p-3 text-[12px] text-[#8A949C]">{t ? '찾는 자재가 없습니다.' : '표시한 자재가 없습니다. 위에서 찾아 별표를 누르세요.'}</p>
        ) : list.map(c => {
          const on = marked.has(c.id)
          return (
            <button key={c.id} type="button" disabled={!canEdit} onClick={() => onToggle(c)} aria-pressed={on}
              className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left border-b border-[#F6F6F7] hover:bg-[#FCEEF3] disabled:cursor-default">
              <Star size={18} className={on ? 'text-[#D60051] shrink-0' : 'text-[#C2C7CC] shrink-0'} fill={on ? 'currentColor' : 'none'} />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold text-[#111111] truncate">{c.item_name || '(자재명 없음)'}</span>
                <span className="block text-[11px] text-[#5A666F]">{where(c)}{c.category_mid ? ` · ${c.category_mid}` : ''}{c.erp_code ? ` · ${c.erp_code}` : ''}</span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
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
@media print { .sheet.empty { display:none } .cell.blank span { display:none } .cell.blank { outline-color:transparent } }
.slot { position:relative; display:flex } .slot > .cell { flex:1 }
.slot .x { position:absolute; top:2mm; right:2mm; width:8mm; height:8mm; border-radius:50%; background:#111; color:#fff; font-size:14pt; line-height:1; cursor:pointer }
.slot .x:hover { background:#D60051 } .slot .x:focus-visible { outline:2px solid #D60051; outline-offset:2px }
.cell.blank { align-items:center; justify-content:center; background:#fff; cursor:pointer; border:0; font:inherit }
.cell.blank span { border:0.6mm dashed #C2C7CC; border-radius:1.2mm; width:100%; height:100%; display:flex; align-items:center; justify-content:center; font-size:14pt; font-weight:700; color:#8A949C }
.cell.blank:hover span, .cell.blank:focus-visible span { border-color:#D60051; color:#D60051; background:#FCEEF3 } .cell.blank:focus-visible { outline-color:#D60051 }
@media screen { .sheet.editing td[contenteditable="true"] { cursor:text; box-shadow:inset 0 0 0 1px #F4A3BF }
  .sheet.editing td[contenteditable="true"]:focus { outline:none; box-shadow:inset 0 0 0 2px #D60051 } }
`
