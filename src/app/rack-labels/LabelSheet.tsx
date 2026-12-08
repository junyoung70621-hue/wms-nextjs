'use client'

// 박스 QR 라벨 시트 — 필요한 것만 골라 인쇄 / 직접 만든 라벨 추가 / 이미 쓴 라벨지는 앞 칸 비우고 이어서
import { useMemo, useState } from 'react'
import QRCode from 'qrcode'
import { boxLabel } from '@/lib/boxQr'

export type Label = { key: string; rack_no: string; shelf: string | null; box_no: string; svg: string }
type Custom = Label & { text: string }

const PER_SHEET = 40
const field = 'h-8 px-2 text-[12px] rounded-md border border-[#E3E1DE] bg-white focus-visible:outline-2 focus-visible:outline-[#D60051]'
const btn = 'h-8 px-3 text-[12px] rounded-md border border-[#E3E1DE] bg-white text-[#2F3941] hover:border-[#D60051] disabled:opacity-50'

export default function LabelSheet({ labels, origin }: { labels: Label[]; origin: string }) {
  const [sel, setSel] = useState<Set<string>>(() => new Set(labels.map(l => l.key)))
  const [custom, setCustom] = useState<Custom[]>([])
  const [skip, setSkip] = useState(0)
  const [f, setF] = useState({ rack: '', shelf: '', box: '', text: '', copies: '1' })
  const [err, setErr] = useState('')

  const total = labels.filter(l => sel.has(l.key)).length + custom.length
  const sheets = Math.ceil((total + skip) / PER_SHEET)
  const all = sel.size === labels.length
  const toggle = (k: string) => setSel(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })

  async function add() {
    const rack = f.rack.trim(), shelf = f.shelf.trim() || null, box = f.box.trim()
    const copies = Math.trunc(Number(f.copies))
    if (!rack || !box) { setErr('렉과 박스 번호는 꼭 넣어 주세요'); return }
    if (!(copies >= 1 && copies <= 40)) { setErr('장수는 1~40'); return }
    const p = new URLSearchParams({ rack, ...(shelf ? { shelf } : {}), box })
    const svg = await QRCode.toString(`${origin}/rack-map?${p}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
    const text = f.text.trim() || boxLabel(rack, shelf, box)
    const base = Date.now()
    setCustom(c => [...c, ...Array.from({ length: copies }, (_, i) => ({ key: `c${base}-${i}`, rack_no: rack, shelf, box_no: box, svg, text }))])
    setF({ ...f, box: '', text: '', copies: '1' }); setErr('')
  }

  // 인쇄 순서: 빈 칸 → 고른 라벨 → 직접 만든 라벨. 안 고른 라벨은 화면에만 흐리게
  const cells = useMemo(() => [
    ...Array.from({ length: skip }, (_, i) => ({ kind: 'skip' as const, key: `s${i}` })),
    ...labels.map(l => ({ kind: 'box' as const, key: l.key, l, text: boxLabel(l.rack_no, l.shelf, l.box_no), on: sel.has(l.key) })),
    ...custom.map(l => ({ kind: 'custom' as const, key: l.key, l, text: l.text, on: true })),
  ], [labels, custom, sel, skip])

  return (
    <>
      <div className="mb-4 space-y-2 rounded-md border border-[#E3E1DE] bg-[#F6F6F7] p-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#2F3941]">
          <b className="text-[#111111]">인쇄할 라벨 {total}장</b>
          <span className="text-[#5A666F]">(A4 {sheets}장)</span>
          <button type="button" className={btn} onClick={() => setSel(all ? new Set() : new Set(labels.map(l => l.key)))}>
            {all ? '전체 해제' : '전체 선택'}
          </button>
          <span className="text-[#8A949C]">라벨을 눌러 넣고 빼기</span>
          <label className="ml-auto flex items-center gap-1.5">
            이미 쓴 라벨지: 앞
            <input type="number" min={0} max={PER_SHEET - 1} value={skip} className={`${field} w-16`}
              onChange={e => setSkip(Math.min(PER_SHEET - 1, Math.max(0, Math.trunc(Number(e.target.value)) || 0)))} />
            칸 비우고 인쇄
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[#2F3941]">
          <b className="text-[#111111] mr-1">직접 만들기</b>
          <input placeholder="렉 (예: 10-1)" value={f.rack} onChange={e => setF({ ...f, rack: e.target.value })} className={`${field} w-28`} aria-label="렉" />
          <input placeholder="선반 (없으면 비움)" value={f.shelf} onChange={e => setF({ ...f, shelf: e.target.value })} className={`${field} w-32`} aria-label="선반" />
          <input placeholder="박스" value={f.box} onChange={e => setF({ ...f, box: e.target.value })} className={`${field} w-20`} aria-label="박스"
            onKeyDown={e => { if (e.key === 'Enter') add() }} />
          <input placeholder="라벨 글자 (비우면 렉-선반-BOX)" value={f.text} onChange={e => setF({ ...f, text: e.target.value })} className={`${field} w-56`} aria-label="라벨 글자" />
          <input type="number" min={1} max={40} value={f.copies} onChange={e => setF({ ...f, copies: e.target.value })} className={`${field} w-16`} aria-label="장수" />
          <span>장</span>
          <button type="button" className={btn} onClick={add}>추가</button>
          {custom.length > 0 && <button type="button" className={btn} onClick={() => setCustom([])}>직접 만든 것 비우기 ({custom.length})</button>}
          {err && <span role="alert" className="text-[#D60051]">{err}</span>}
        </div>
      </div>

      {cells.length === 0 ? (
        <p className="text-[13px] text-[#8A949C]">박스 번호가 등록된 자재가 없습니다. 위에서 직접 만들 수 있습니다.</p>
      ) : (
        // 라벨 1칸 ≈ 38×34mm (글자 위 + QR 22mm 아래), A4 5열×8줄 = 40개
        <div className="grid grid-cols-5 gap-[1.5mm] w-[194mm]">
          {cells.map(c => c.kind === 'skip' ? (
            <div key={c.key} className="h-[33.5mm] border border-dashed border-[#E3E1DE] flex items-center justify-center text-[10px] text-[#B8BEC3] print:border-transparent print:text-transparent">빈 칸</div>
          ) : (
            <button type="button" key={c.key} aria-pressed={c.on} onClick={() => c.kind === 'box' ? toggle(c.key) : setCustom(x => x.filter(y => y.key !== c.key))}
              title={c.kind === 'box' ? (c.on ? '누르면 인쇄에서 뺌' : '누르면 인쇄에 넣음') : '누르면 지움'}
              className={`label relative flex flex-col items-center justify-center border border-dashed h-[33.5mm] px-[1mm] break-inside-avoid
                ${c.on ? 'border-[#9AA3AA]' : 'border-[#E3E1DE] opacity-25 print:hidden'} ${c.kind === 'custom' ? 'bg-[#FCEEF3] print:bg-white' : ''}
                focus-visible:outline-2 focus-visible:outline-[#D60051]`}>
              <div className="text-[9.5pt] font-bold text-[#111111] leading-none whitespace-nowrap tracking-tight">{c.text}</div>
              <div className="qr w-[22mm] h-[22mm] mt-[1.5mm]" dangerouslySetInnerHTML={{ __html: c.l.svg }} />
            </button>
          ))}
        </div>
      )}
    </>
  )
}
