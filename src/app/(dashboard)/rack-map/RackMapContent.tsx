'use client'

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import type { SessionUser } from '@/lib/session'
import { NO_WAREHOUSE } from '@/constants/centers'
import GuestCallout from '@/components/auth/GuestCallout'
import TerminalBoxSection from '@/components/TerminalBoxSection'
import WarehouseMap from './WarehouseMap'

type Item = {
  id: number
  item_name: string
  quantity: number
  rack_no: string | null
  shelf: string | null
  box_no: string | null
  category_large: string | null
  category_mid: string | null
  category_small: string | null
}

type BoxTerminal = {
  trcn_id: string
  rack_no: string | null
  shelf: string | null
  box_no: string | null
  warehouse_id: number | null
  device_type: string | null
}

type RackGroup = {
  rack_no: string
  shelves: Record<string, Item[]>
}

function groupByRack(items: Item[]): { racks: RackGroup[]; noRack: Item[] } {
  const rackMap: Record<string, Record<string, Item[]>> = {}
  const noRack: Item[] = []

  for (const item of items) {
    if (!item.rack_no) { noRack.push(item); continue }
    if (!rackMap[item.rack_no]) rackMap[item.rack_no] = {}
    const shelf = item.shelf ?? '미지정'
    if (!rackMap[item.rack_no][shelf]) rackMap[item.rack_no][shelf] = []
    rackMap[item.rack_no][shelf].push(item)
  }

  const racks = Object.entries(rackMap)
    .sort(([a], [b]) => a.localeCompare(b, 'ko'))
    .map(([rack_no, shelves]) => ({ rack_no, shelves }))

  return { racks, noRack }
}

function ItemChip({ item, onClick }: { item: Item; onClick: () => void }) {
  const low = item.quantity === 0
  return (
    <button
      onClick={onClick}
      className={`text-left w-full px-2 py-1 rounded text-[11px] transition-colors ${
        low
          ? 'bg-red-50 border border-red-200 hover:bg-red-100'
          : 'bg-white border border-[rgba(0,0,0,0.08)] hover:bg-gray-50'
      }`}
    >
      <div className="font-medium text-[#111111] truncate leading-tight">{item.item_name}</div>
      <div className={`text-[10px] mt-0.5 ${low ? 'text-red-500 font-bold' : 'text-[#8A949C]'}`}>
        {item.quantity.toLocaleString()}개
        {item.box_no ? ` · ${item.box_no}` : ''}
      </div>
    </button>
  )
}

// 같은 자재명의 다른 박스로 수량 이동(분할)
function MoveBoxSection({ item, items, onMoved }: { item: Item; items: Item[]; onMoved: () => void }) {
  const name = item.item_name.trim()
  const targets = items
    .filter(i => i.id !== item.id && i.item_name.trim() === name)
    .sort((a, b) => coordKey(a.rack_no, a.shelf, a.box_no).localeCompare(coordKey(b.rack_no, b.shelf, b.box_no), 'ko', { numeric: true }))
  const [toId, setToId] = useState<number | 'new' | null>(null)
  const [coord, setCoord] = useState({ rack_no: item.rack_no ?? '', shelf: item.shelf ?? '', box_no: '' })
  const [qty, setQty] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  async function move() {
    const n = Number(qty)
    if (!toId) { setMsg('옮길 박스를 선택해 주세요.'); return }
    if (toId === 'new' && (!coord.rack_no.trim() || !coord.box_no.trim())) { setMsg('새 박스의 랙과 박스 번호를 입력해 주세요.'); return }
    if (!Number.isInteger(n) || n < 1 || n > item.quantity) { setMsg(`수량은 1 ~ ${item.quantity}개`); return }
    setBusy(true); setMsg('')
    try {
      const res = await fetch('/api/warehouse/move-box', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from_id: item.id, quantity: n, ...(toId === 'new' ? { to: coord } : { to_id: toId }) }),
      })
      const d = await res.json()
      if (!res.ok || d.error) { setMsg(d.error || '이동 실패'); return }
      setQty(''); setToId(null); onMoved()
    } catch { setMsg('이동 실패') } finally { setBusy(false) }
  }

  return (
    <div className="border-t border-[#E3E1DE] pt-3 space-y-2">
      <div className="text-[11px] font-bold text-[#5A666F]">
        다른 박스로 이동 <span className="font-normal text-[#8A949C]">— 같은 자재명 박스 {targets.length}곳 또는 새 박스</span>
      </div>
      <div className="space-y-1 max-h-40 overflow-y-auto">
        {targets.map(t => (
          <button key={t.id} type="button" onClick={() => setToId(t.id)}
            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border text-left text-[11px] ${
              toId === t.id ? 'border-[#D60051] bg-[#FCEEF3]' : 'border-[#E3E1DE] bg-white hover:bg-[#F1F1F0]'}`}>
            <span className="text-[#111111]">랙 {t.rack_no ?? '-'} · 선반 {t.shelf ?? '-'} · 박스 {t.box_no ?? '-'}</span>
            <span className="text-[#5A666F] flex-shrink-0">{t.quantity.toLocaleString()}개</span>
          </button>
        ))}
        <button type="button" onClick={() => setToId('new')}
          className={`w-full px-2.5 py-1.5 rounded-md border border-dashed text-left text-[11px] ${
            toId === 'new' ? 'border-[#D60051] bg-[#FCEEF3] text-[#D60051]' : 'border-[#C9C7C4] bg-white text-[#5A666F] hover:bg-[#F1F1F0]'}`}>
          + 새 박스로 나누기 (빈 박스 위치 직접 입력)
        </button>
      </div>
      {toId === 'new' && (
        <div className="grid grid-cols-3 gap-1.5">
          {([['rack_no', '랙'], ['shelf', '선반'], ['box_no', '박스']] as const).map(([k, label]) => (
            <div key={k}>
              <label className="text-[10px] text-[#5A666F] block mb-0.5">{label}{k !== 'shelf' && <span className="text-[#D60051]"> *</span>}</label>
              <Input value={coord[k]} onChange={e => setCoord(c => ({ ...c, [k]: e.target.value }))}
                className="h-8 text-[12px] bg-white" />
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Input type="number" min={1} max={item.quantity} value={qty} onChange={e => setQty(e.target.value)}
          placeholder={`이동 수량 (최대 ${item.quantity})`} className="h-8 text-[12px] bg-white" />
        <button onClick={move} disabled={busy || item.quantity < 1}
          className="h-8 px-3 text-[12px] rounded-md bg-[#111111] text-white hover:bg-[#2F3941] disabled:opacity-60 flex-shrink-0">
          {busy ? '이동 중…' : '이동'}
        </button>
      </div>
      {msg && <div className="text-[11px] text-[#D60051]">{msg}</div>}
    </div>
  )
}

// 사용 차감 — 증감량(delta)으로 보내 서버가 CAS로 차감 (현재 수량 암산·덮어쓰기 실수 방지)
function UseSection({ item, onDone }: { item: Item; onDone: () => void }) {
  const [qty, setQty] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  async function use() {
    const n = Number(qty)
    if (!Number.isInteger(n) || n < 1 || n > item.quantity) { setMsg(`수량은 1 ~ ${item.quantity}개`); return }
    setBusy(true); setMsg('')
    try {
      const res = await fetch('/api/warehouse/item', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, delta: -n, reason: reason.trim() || '사용' }),
      })
      const d = await res.json()
      if (!res.ok || d.error) { setMsg(d.error || '차감 실패'); return }
      setQty(''); setReason(''); setMsg(`${n}개 차감 완료`); onDone()
    } catch { setMsg('차감 실패') } finally { setBusy(false) }
  }

  return (
    <div className="rounded-lg border border-[#E3E1DE] bg-[#F6F6F7] p-2.5 space-y-1.5">
      <div className="text-[11px] font-bold text-[#5A666F]">
        사용(재고 차감) <span className="font-normal text-[#8A949C]">— 현재 {item.quantity.toLocaleString()}개</span>
      </div>
      <div className="flex gap-1.5">
        <Input type="number" inputMode="numeric" min={1} max={item.quantity} value={qty}
          onChange={e => setQty(e.target.value)} placeholder="사용 수량" className="h-9 w-24 text-[13px] bg-white" />
        <Input value={reason} onChange={e => setReason(e.target.value)} placeholder="사유 (기본: 사용)"
          className="h-9 flex-1 min-w-0 text-[13px] bg-white" />
        <button onClick={use} disabled={busy || item.quantity < 1}
          className="h-9 px-3 text-[13px] rounded-md bg-[#D60051] text-white hover:bg-[#A3003D] disabled:opacity-60 flex-shrink-0">
          {busy ? '처리 중…' : '차감'}
        </button>
      </div>
      {msg && <div className={`text-[11px] ${msg.endsWith('완료') ? 'text-[#2F3941]' : 'text-[#D60051]'}`}>{msg}</div>}
    </div>
  )
}

function ItemModal({ item, items, canEdit, location, onClose, onSaved, onBoxChanged }: {
  item: Item; items: Item[]; canEdit: boolean; location: string; onClose: () => void; onSaved: () => void; onBoxChanged: () => void
}) {
  const [form, setForm] = useState({
    item_name: item.item_name,
    quantity: String(item.quantity ?? 0),
    rack_no: item.rack_no ?? '',
    shelf: item.shelf ?? '',
    box_no: item.box_no ?? '',
    category_large: item.category_large ?? '',
    category_mid: item.category_mid ?? '',
  })
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')
  const set = (k: keyof typeof form) => (v: string) => setForm(f => ({ ...f, [k]: v }))

  // 단말기 IH 추가/삭제로 박스 수량이 서버에서 바뀌면(adjustBoxQuantity) 수량 입력칸도 자동 동기화
  useEffect(() => {
    setForm(f => ({ ...f, quantity: String(item.quantity ?? 0) }))
  }, [item.quantity])

  // 수량이 기존과 달라졌는지 → 사유 입력 노출/필수
  const qtyChanged = (Number(form.quantity) || 0) !== (item.quantity ?? 0)

  async function save() {
    if (qtyChanged && !reason.trim()) { setMsg('수량 변경 사유를 입력해 주세요.'); return }
    setSaving(true); setMsg('')
    try {
      const res = await fetch('/api/warehouse/item', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: item.id,
          base_quantity: item.quantity, // 서버: 수량 그대로면 미변경, 바꿨으면 이 값일 때만 적용
          item_name: form.item_name,
          quantity: Number(form.quantity) || 0,
          rack_no: form.rack_no || null,
          shelf: form.shelf || null,
          box_no: form.box_no || null,
          category_large: form.category_large || null,
          category_mid: form.category_mid || null,
          reason: qtyChanged ? reason.trim() : undefined,
        }),
      })
      const d = await res.json()
      if (!res.ok || d.error) { setMsg(d.error || '저장 실패'); setSaving(false); return }
      onSaved()
    } catch { setMsg('저장 실패'); setSaving(false) }
  }

  const FIELDS: [keyof typeof form, string, boolean][] = [
    ['item_name', '품명', false],
    ['quantity', '수량', true],
    ['rack_no', '랙', false],
    ['shelf', '선반', false],
    ['box_no', '박스', false],
    ['category_large', '대분류', false],
    ['category_mid', '중분류', false],
  ]

  const isTerminalBox = item.category_mid === '단말기'

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className={`bg-white rounded-xl shadow-xl p-5 max-w-full max-h-[85vh] overflow-y-auto space-y-3 ${isTerminalBox ? 'w-[440px]' : 'w-[360px]'}`} onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <h3 className="text-[14px] font-bold text-[#111111] truncate pr-2">{item.item_name}</h3>
          <button onClick={onClose} className="text-[#8A949C] hover:text-[#111111] text-lg leading-none flex-shrink-0">×</button>
        </div>

        {canEdit && !isTerminalBox && <UseSection item={item} onDone={onBoxChanged} />}

        {canEdit ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              {FIELDS.map(([key, label, num]) => (
                <div key={key} className={key === 'item_name' ? 'col-span-2' : ''}>
                  <label className="text-[11px] text-[#5A666F] block mb-0.5">{label}</label>
                  <Input
                    type={num ? 'number' : 'text'}
                    value={form[key]}
                    onChange={e => set(key)(e.target.value)}
                    className="h-8 text-[12px] bg-white"
                  />
                </div>
              ))}
            </div>
            {qtyChanged && (
              <div>
                <label className="text-[11px] text-[#5A666F] block mb-0.5">
                  수량 변경 사유 <span className="text-[#D60051]">*</span>
                  <span className="text-[#8A949C] ml-1">({item.quantity.toLocaleString()} → {(Number(form.quantity) || 0).toLocaleString()})</span>
                </label>
                <Input
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                  placeholder="예: 실사 조정 / 입고 / 폐기"
                  className="h-8 text-[12px] bg-white"
                />
              </div>
            )}
            {msg && <div className="text-[11px] text-[#D60051]">{msg}</div>}
            <div className="flex justify-end gap-2 pt-1">
              <button onClick={onClose}
                className="h-8 px-3 text-[12px] rounded-md border border-[#E3E1DE] text-[#2F3941] hover:bg-[#F1F1F0]">취소</button>
              <button onClick={save} disabled={saving}
                className="h-8 px-3 text-[12px] rounded-md bg-[#D60051] text-white hover:bg-[#A3003D] disabled:opacity-60">
                {saving ? '저장 중…' : '저장'}
              </button>
            </div>
            <p className="text-[10px] text-[#8A949C]">재고 현황과 동일한 데이터로, 저장 시 즉시 반영됩니다.</p>
          </>
        ) : (
          <table className="w-full text-[12px]">
            <tbody className="divide-y divide-[rgba(0,0,0,0.05)]">
              {[
                ['수량', `${item.quantity.toLocaleString()}개`],
                ['랙', item.rack_no ?? '-'],
                ['선반', item.shelf ?? '-'],
                ['박스', item.box_no ?? '-'],
                ['대분류', item.category_large ?? '-'],
                ['중분류', item.category_mid ?? '-'],
              ].map(([k, v]) => (
                <tr key={k}>
                  <td className="py-1.5 pr-3 text-[#5A666F] w-16">{k}</td>
                  <td className="py-1.5 font-medium text-[#111111]">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {canEdit && !isTerminalBox && <MoveBoxSection item={item} items={items} onMoved={onBoxChanged} />}
        {isTerminalBox && <TerminalBoxSection item={item} canEdit={canEdit} location={location} onChanged={onBoxChanged} />}
      </div>
    </div>
  )
}

// 좌표(랙|선반|박스) 키 — box_terminals 와 자재(warehouse) 연결용
const coordKey = (r: string | null, s: string | null, b: string | null) => `${r ?? ''}|${s ?? ''}|${b ?? ''}`

// 한 박스(좌표/warehouse_id)에 속한 단말기(IH) 목록 추출 — itemIhMap 과 동일 규칙
function terminalsForBox(boxItems: Item[], terminals: BoxTerminal[]): BoxTerminal[] {
  const ids = new Set(boxItems.map(i => i.id))
  const keys = new Set(boxItems.map(i => coordKey(i.rack_no, i.shelf, i.box_no)))
  return terminals.filter(t =>
    (t.warehouse_id != null && ids.has(t.warehouse_id)) ||
    (t.warehouse_id == null && keys.has(coordKey(t.rack_no, t.shelf, t.box_no))))
}

type BoxGroup = { boxNo: string | null; items: Item[] }

// 약도에서 렉 클릭 → 렉 앞에 선 사람 시선의 정면도 (선반 1단이 맨 아래, 단당 박스 4칸)
type RackFocus = { shelf: string; boxNo: string | null; itemName: string }

// 박스번호는 1단 1~4, 2단 5~8 … 순서 (1번 = 맨 아래 왼쪽). 왼→오 순서는 번호 오름차순.
const SLOTS = 4
const ROW_H = 72 // 단 높이(px) = 박스칸 64 + 빔 8

function groupBoxes(list: Item[]): BoxGroup[] {
  const m = new Map<string, Item[]>()
  for (const it of list) {
    const k = it.box_no ?? ''
    if (!m.has(k)) m.set(k, [])
    m.get(k)!.push(it)
  }
  return [...m.entries()]
    .map(([b, arr]) => ({ boxNo: b === '' ? null : b, items: arr }))
    .sort((x, y) => String(x.boxNo ?? '').localeCompare(String(y.boxNo ?? ''), 'ko', { numeric: true }))
}

// 한 단의 박스를 칸에 배치: 번호 규칙에 맞으면 정위치, 아니면(입력 오류 등) 남는 칸부터 채움
function layoutShelf(level: number, boxes: BoxGroup[]): (BoxGroup | null)[] {
  const slots: (BoxGroup | null)[] = Array(SLOTS).fill(null)
  const rest: BoxGroup[] = []
  for (const b of boxes) {
    const idx = b.boxNo == null ? -1 : Number(b.boxNo) - ((level - 1) * SLOTS + 1)
    if (Number.isInteger(idx) && idx >= 0 && idx < SLOTS && !slots[idx]) slots[idx] = b
    else rest.push(b)
  }
  for (const b of rest) {
    const i = slots.indexOf(null)
    if (i >= 0) slots[i] = b
    else slots.push(b)
  }
  return slots
}

function RackDetailModal({ rackNo, label, items, terminals, focus, canEdit, onBoxClick, onClose }: {
  rackNo: string; label: string; items: Item[]; terminals: BoxTerminal[]; focus?: RackFocus; canEdit: boolean
  onBoxClick: (b: { shelf: string; boxNo: string | null; items: Item[] }) => void; onClose: () => void
}) {
  const isFocusBox = (shelf: string, boxNo: string | null) =>
    !!focus && focus.shelf === shelf && (focus.boxNo ?? '') === (boxNo ?? '')
  const rackItems = items.filter(i => i.rack_no === rackNo)

  // 숫자 선반 → 단, 그 외(null·빈값) → 미지정
  const byLevel = new Map<number, Item[]>()
  const unassigned: Item[] = []
  for (const it of rackItems) {
    const n = Number(it.shelf)
    if (it.shelf && Number.isInteger(n) && n >= 1) {
      if (!byLevel.has(n)) byLevel.set(n, [])
      byLevel.get(n)!.push(it)
    } else unassigned.push(it)
  }
  const topLevel = Math.max(6, ...byLevel.keys())
  const levels = Array.from({ length: topLevel }, (_, i) => topLevel - i) // 위 → 아래
    .map(level => ({ level, slots: layoutShelf(level, groupBoxes(byLevel.get(level) ?? [])) }))
  const cols = Math.max(SLOTS, ...levels.map(l => l.slots.length))
  const looseBoxes = groupBoxes(unassigned)

  const boxTile = (shelf: string, box: BoxGroup, key: string) => {
    const qty = box.items.reduce((s, it) => s + (it.quantity || 0), 0)
    const ihCount = terminalsForBox(box.items, terminals).length
    const hit = isFocusBox(shelf, box.boxNo)
    return (
      <button
        key={key}
        type="button"
        onClick={() => onBoxClick({ shelf, boxNo: box.boxNo, items: box.items })}
        title={`선반 ${shelf} · 박스 ${box.boxNo ?? '미지정'}`}
        className={`relative h-full w-full min-w-0 rounded-[3px] border text-center px-1 py-1 transition-transform hover:-translate-y-[2px] ${
          hit ? 'box-target border-[#D60051] ring-2 ring-[#D60051]' : 'border-[#B98A4E]'}`}
        style={{ background: hit ? 'linear-gradient(180deg,#FFE3EC,#F7C6D6)' : 'linear-gradient(180deg,#E9C99A,#D9B27A)' }}
      >
        <div className={`text-[15px] font-extrabold leading-none ${hit ? 'text-[#D60051]' : 'text-[#5B3D16]'}`}>{box.boxNo ?? '-'}</div>
        <div className="text-[9px] text-[#5B3D16]/80 mt-1 leading-tight truncate">
          {box.items.length}품목 · {qty.toLocaleString()}개{ihCount > 0 ? ` · IH ${ihCount}` : ''}
        </div>
      </button>
    )
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-[680px] max-w-full max-h-[90vh] flex flex-col modal-pop" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#E3E1DE]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[14px] font-bold text-[#D60051] flex-shrink-0">{label}</span>
            <span className="text-[11px] text-[#8A949C] flex-shrink-0">{rackItems.length}개 품목</span>
            {focus && (
              <span className="text-[11px] px-2 py-0.5 rounded bg-[#FCEEF3] text-[#D60051] truncate">
                {focus.itemName} → 선반 {focus.shelf} · 박스 {focus.boxNo ?? '미지정'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 flex-shrink-0">
            {canEdit && rackItems.length > 0 && (
              <a href={`/status-cards?center=${encodeURIComponent('자재센터')}&rack=${encodeURIComponent(rackNo)}`} target="_blank" rel="noopener"
                className="text-[11px] font-semibold text-[#2F3941] underline underline-offset-2 hover:text-[#D60051]">이 렉 현황표 카드</a>
            )}
            <button onClick={onClose} className="text-[#8A949C] hover:text-[#111111] text-lg leading-none">×</button>
          </div>
        </div>

        <div className="p-4 overflow-y-auto bg-gradient-to-b from-[#F6F6F7] to-[#E9E8E5] rounded-b-xl">
          {rackItems.length === 0 ? (
            <div className="text-[12px] text-[#8A949C] py-8 text-center">이 렉에 등록된 자재가 없습니다.</div>
          ) : (
            <>
              <div className="text-[10px] text-[#8A949C] mb-2 text-center">렉 정면 · 1단(박스 1~4)이 맨 아래</div>
              {/* 렉 정면도: 단 라벨 | 좌기둥 + 단별 박스·빔 + 우기둥, 아래 바닥 */}
              <div className="rack-approach mx-auto max-w-[580px] flex">
                <div className="w-8 flex-shrink-0">
                  {levels.map(({ level }) => (
                    <div key={level} style={{ height: ROW_H }}
                      className={`flex items-center justify-end pr-1.5 text-[10px] font-bold ${focus?.shelf === String(level) ? 'text-[#D60051]' : 'text-[#5A666F]'}`}>
                      {level}단
                    </div>
                  ))}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex">
                    <div className="w-2.5 flex-shrink-0 rounded-t-sm bg-gradient-to-r from-[#6B7680] to-[#8A949C]" />
                    <div className="flex-1 min-w-0 bg-[#2F3941]/[0.06]">
                      {levels.map(({ level, slots }) => {
                        const shelf = String(level)
                        return (
                          <div key={level} style={{ height: ROW_H }} className="flex flex-col">
                            <div className="flex-1 grid gap-1.5 px-1.5 pt-2 pb-1" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                              {Array.from({ length: cols }, (_, ci) => {
                                const box = slots[ci]
                                return box
                                  ? boxTile(shelf, box, `${level}-${ci}`)
                                  : <div key={`${level}-${ci}`} className="rounded-[3px] border border-dashed border-[#C9CED3]" />
                              })}
                            </div>
                            {/* 선반 빔 */}
                            <div className={`h-2 flex-shrink-0 ${focus?.shelf === shelf ? 'bg-[#D60051]' : 'bg-[#E08A3C]'} shadow-[0_2px_0_rgba(0,0,0,.18)]`} />
                          </div>
                        )
                      })}
                    </div>
                    <div className="w-2.5 flex-shrink-0 rounded-t-sm bg-gradient-to-l from-[#6B7680] to-[#8A949C]" />
                  </div>
                  {/* 바닥 */}
                  <div className="h-2.5 rounded-b bg-[#2F3941]" />
                </div>
              </div>

              {looseBoxes.length > 0 && (
                <div className="mt-4 rounded-lg border border-[#E3E1DE] bg-white p-2">
                  <div className="text-[11px] font-bold text-[#5A666F] mb-1.5">선반 미지정</div>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                    {looseBoxes.map((box, bi) => (
                      <div key={box.boxNo ?? `none-${bi}`} className="h-[56px]">{boxTile('미지정', box, `loose-${bi}`)}</div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

// 박스 클릭 → 박스 내용물(품목 + 단말기 IH) 팝업
function BoxContentModal({ rackNo, shelf, boxNo, items, terminals, onItemClick, onClose, markHref }: {
  rackNo: string; shelf: string; boxNo: string | null; items: Item[]; terminals: BoxTerminal[]
  onItemClick: (it: Item) => void; onClose: () => void; markHref: string | null
}) {
  const ihList = terminalsForBox(items, terminals)
  const sorted = [...items].sort((a, b) => a.item_name.localeCompare(b.item_name, 'ko', { numeric: true }))

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-[460px] max-w-full max-h-[85vh] flex flex-col modal-pop" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between px-4 py-3 border-b border-[#E3E1DE]">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[14px] font-bold text-[#111111] truncate">
              <span>📦</span><span className="truncate">박스 {boxNo ?? '미지정'}</span>
            </div>
            <div className="text-[11px] text-[#8A949C] mt-0.5">랙 {rackNo} · 선반 {shelf}</div>
            {/* 현황표 다시 뽑기 표시(품명·분류 바꾸기)는 QR 박스 화면에서 — 로그인 작업자도 그대로 사용 */}
            {markHref && (
              <a href={markHref} className="inline-block mt-1.5 text-[12px] font-semibold text-[#D60051] underline underline-offset-2">
                ★ 현황표 다시 뽑기 (품명·분류 바꾸기)
              </a>
            )}
          </div>
          <button onClick={onClose} className="text-[#8A949C] hover:text-[#111111] text-lg leading-none flex-shrink-0">×</button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          {/* 품목 목록 */}
          <div>
            <div className="text-[11px] font-bold text-[#5A666F] mb-1.5">📋 품목 <span className="text-[#8A949C] font-normal">({sorted.length})</span></div>
            {sorted.length === 0 ? (
              <div className="text-[11px] text-[#8A949C]">품목이 없습니다.</div>
            ) : (
              <div className="space-y-1">
                {sorted.map(it => {
                  const low = it.quantity === 0
                  return (
                    <button
                      key={it.id}
                      onClick={() => onItemClick(it)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-colors ${
                        low ? 'bg-red-50 border-red-200 hover:bg-red-100' : 'bg-white border-[#E3E1DE] hover:bg-[#F1F1F0]'
                      }`}
                    >
                      <span className="text-[12px] font-medium text-[#111111] truncate">{it.item_name}</span>
                      <span className={`text-[11px] flex-shrink-0 ${low ? 'text-red-500 font-bold' : 'text-[#5A666F]'}`}>{it.quantity.toLocaleString()}개</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* 박스 내 단말기(IH) */}
          {ihList.length > 0 && (
            <div>
              <div className="text-[11px] font-bold text-[#5A666F] mb-1.5">📟 박스 내 단말기 <span className="text-[#8A949C] font-normal">({ihList.length})</span></div>
              <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                {ihList.map(t => (
                  <span key={t.trcn_id} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#F1F1F0] border border-[#E3E1DE] text-[10px] text-[#2F3941]">
                    <span className="font-mono">{t.trcn_id}</span>
                    {t.device_type && <span className="text-[#8A949C]">{t.device_type}</span>}
                  </span>
                ))}
              </div>
            </div>
          )}

          <p className="text-[10px] text-[#8A949C]">품목을 클릭하면 상세·수정 화면이 열립니다.</p>
        </div>
      </div>
    </div>
  )
}

// 박스 QR 딥링크 좌표 (page.tsx가 searchParams에서 만들어 전달). t = 같은 박스 재스캔 구분용
export type QrBox = { rack: string; shelf: string | null; box: string; t?: string | null }

// 박스(랙·선반·박스번호)에 속한 자재 — RackDetailModal 묶음 규칙과 동일 (숫자 선반=단, 그 외='미지정')
const isLevel = (s: string | null) => !!s && Number.isInteger(Number(s)) && Number(s) >= 1
function boxItemsOf(data: Item[], rackNo: string, shelf: string, boxNo: string | null): Item[] {
  return data.filter(i =>
    i.rack_no === rackNo &&
    (i.box_no || null) === boxNo &&
    (shelf === '미지정' ? !isLevel(i.shelf) : Number(i.shelf) === Number(shelf)))
}

export default function RackMapContent({ user, qrBox = null }: { user: SessionUser | null; qrBox?: QrBox | null }) {
  const [items,    setItems]    = useState<Item[]>([])
  const [terminals, setTerminals] = useState<BoxTerminal[]>([])
  const [centers,  setCenters]  = useState<string[]>([])
  const [center,   setCenter]   = useState('')
  const [loading,  setLoading]  = useState(true)
  const [error,    setError]    = useState('')
  const [search,   setSearch]   = useState('')
  const [selected, setSelected] = useState<Item | null>(null)
  const [selectedRack, setSelectedRack] = useState<{ rackNo: string; label: string; focus?: RackFocus } | null>(null)
  // 좌표만 보관 → 품목은 items 에서 매번 계산 (저장·차감 후 reload 시 박스 팝업 자동 갱신)
  const [selectedBox, setSelectedBox] = useState<{ rackNo: string; shelf: string; boxNo: string | null } | null>(null)
  const [focused, setFocused] = useState(false)
  // 검색 결과 hover → 지도에서 해당 렉 깜빡임 / 클릭 → 대상 고정(렉 클릭 시 선반·박스 강조 팝업)
  const [hoverRack, setHoverRack] = useState<string | null>(null)
  const [target, setTarget] = useState<{ rackNo: string; focus: RackFocus } | null>(null)

  const userCenter = user ? (user.assigned_center ?? user.center) : '자재센터'

  useEffect(() => {
    if (!user) {
      // 게스트 미리보기: API는 401이므로 호출 생략, 자재센터 약도(빈 데이터)만 렌더
      setCenters(['자재센터'])
      setCenter('자재센터')
      setLoading(false)
      return
    }
    const isManager = user.role === 'admin' || user.role === 'materials'
    // 자체 창고가 없는 센터(고객지원사업부)는 서버가 허용한 자재센터 지도를 조회
    const noOwnMap = NO_WAREHOUSE.has(userCenter)
    // QR 딥링크면 자재센터 고정
    const fixed = qrBox ? '자재센터' : isManager || noOwnMap ? null : userCenter
    fetch('/api/rack-map' + (fixed ? `?center=${encodeURIComponent(fixed)}` : ''))
      .then(r => r.json())
      .then(d => {
        if (d.error) { setError(d.error); return }
        setCenters(d.centers ?? [])
        setCenter(fixed ?? (d.centers?.[0] ?? ''))
        setItems(d.data ?? [])
        setTerminals(d.terminals ?? [])
      })
      .catch(() => setError('로드 실패'))
      .finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const reload = useCallback(async (c: string): Promise<Item[] | null> => {
    if (!c) return null
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`/api/rack-map?center=${encodeURIComponent(c)}`)
      const d = await res.json()
      if (d.error) { setError(d.error); return null }
      const data: Item[] = d.data ?? []
      setItems(data)
      setTerminals(d.terminals ?? [])
      return data
    } catch { setError('로드 실패'); return null }
    finally { setLoading(false) }
  }, [])

  const handleCenterChange = (c: string) => {
    setCenter(c)
    reload(c)
  }

  // 박스 QR 딥링크 → 초기 로드(자재센터) 완료 후 그 박스 팝업. 화면 안에서 재스캔하면 최신 데이터로 다시 로드.
  const qrKey = qrBox ? [qrBox.rack, qrBox.shelf, qrBox.box, qrBox.t].join('|') : ''
  const qrSeen = useRef('')
  useEffect(() => {
    if (!qrBox || !user || loading || error || qrSeen.current === qrKey) return
    const first = qrSeen.current === ''
    qrSeen.current = qrKey
    setSelected(null); setSelectedRack(null)
    setSelectedBox({ rackNo: qrBox.rack, shelf: qrBox.shelf ?? '미지정', boxNo: qrBox.box })
    if (!first || center !== '자재센터') { setCenter('자재센터'); reload('자재센터') }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrKey, loading])

  // 수정 권한: 관리자 / 자재센터 직원(자재파트 포함, guest 제외) — /warehouse·박스단말기와 동일 기준
  const canEdit = !!user && (user.role === 'admin' || (userCenter === '자재센터' && user.role !== 'guest'))

  // 자재 id → 그 박스에 보관된 단말기 IH 목록 (IH 번호 검색용)
  // box_terminals 는 warehouse_id 우선, 없으면 좌표(랙/선반/박스)로 자재와 연결
  const itemIhMap = useMemo(() => {
    const byCoord = new Map<string, number>()
    for (const it of items) byCoord.set(coordKey(it.rack_no, it.shelf, it.box_no), it.id)
    const m = new Map<number, string[]>()
    for (const t of terminals) {
      let id = t.warehouse_id ?? null
      if (id == null) { const f = byCoord.get(coordKey(t.rack_no, t.shelf, t.box_no)); if (f != null) id = f }
      if (id == null) continue
      const arr = m.get(id) ?? []
      arr.push(t.trcn_id)
      m.set(id, arr)
    }
    return m
  }, [items, terminals])

  const ihHit = useCallback((id: number, q: string) =>
    (itemIhMap.get(id) ?? []).find(ih => ih.toLowerCase().includes(q)), [itemIhMap])

  const filtered = useMemo(() => {
    if (!search.trim()) return items
    const q = search.toLowerCase()
    return items.filter(i =>
      i.item_name.toLowerCase().includes(q) ||
      (i.rack_no ?? '').toLowerCase().includes(q) ||
      (i.category_large ?? '').toLowerCase().includes(q) ||
      !!ihHit(i.id, q)
    )
  }, [items, search, ihHit])

  const { racks, noRack } = useMemo(() => groupByRack(filtered), [filtered])

  // 약도용: rack_no → 품목 수 (검색 무관, 전체 기준)
  const rackCounts = useMemo(() => {
    const m: Record<string, number> = {}
    for (const it of items) if (it.rack_no) m[it.rack_no] = (m[it.rack_no] ?? 0) + 1
    return m
  }, [items])

  const isManager = user?.role === 'admin' || user?.role === 'materials'
  const isHub = center === '자재센터'

  // 약도 검색: 자재명/분류/IH 매칭 → 위치(랙·선반·박스) 표시, 매칭 렉 강조
  const matches = useMemo(() => {
    if (!isHub || !search.trim()) return []
    const q = search.toLowerCase()
    const out: (Item & { _ih?: string })[] = []
    for (const i of items) {
      if (!i.rack_no) continue
      const nameHit =
        i.item_name.toLowerCase().includes(q) ||
        (i.category_large ?? '').toLowerCase().includes(q) ||
        (i.category_mid ?? '').toLowerCase().includes(q)
      const hitIh = ihHit(i.id, q)
      if (nameHit) out.push(i)
      else if (hitIh) out.push({ ...i, _ih: hitIh })
    }
    return out
  }, [isHub, search, items, ihHit])
  const highlightRacks = useMemo(
    () => new Set(matches.map(m => m.rack_no!).filter(Boolean)),
    [matches],
  )
  const blinkRacks = useMemo(() => {
    const r = focused && hoverRack ? hoverRack : target?.rackNo
    return r ? new Set([r]) : undefined
  }, [focused, hoverRack, target])

  return (
    <div className="space-y-4">
      {/* 필터 바 */}
      <div className="bg-white rounded-lg border border-[#E3E1DE] p-3">
      <div className="flex flex-wrap gap-2 items-center">
        {isManager && (
          <Select value={center} onValueChange={v => v !== null && handleCenterChange(v)}>
            <SelectTrigger className="h-8 text-[12px] w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {centers.map(c => (
                <SelectItem key={c} value={c} className="text-[12px]">{c}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {isHub ? (
          <div className="relative">
            <Input
              placeholder="자재명·IH 검색 → 랙·선반·박스 위치"
              value={search}
              onChange={e => { setSearch(e.target.value); setTarget(null) }}
              onFocus={() => setFocused(true)}
              onBlur={() => setTimeout(() => setFocused(false), 150)}
              className="h-8 text-[12px] w-72"
            />
            {focused && search.trim() && (
              <div className="absolute z-30 mt-1 w-[380px] max-h-[340px] overflow-auto bg-white border border-[#E3E1DE] rounded-lg shadow-lg">
                {matches.length === 0 ? (
                  <div className="px-3 py-3 text-[12px] text-[#8A949C]">일치하는 자재가 없습니다.</div>
                ) : (
                  <>
                    <div className="px-3 py-1.5 text-[10px] text-[#8A949C] border-b border-[#F1F1F0] sticky top-0 bg-white">
                      {matches.length}개 위치 · 마우스를 올리면 지도에서 깜빡입니다 · 클릭 후 지도의 렉을 누르면 상세
                    </div>
                    {matches.slice(0, 50).map(m => (
                      <button
                        key={m.id}
                        type="button"
                        onMouseEnter={() => setHoverRack(m.rack_no!)}
                        onMouseLeave={() => setHoverRack(null)}
                        onMouseDown={() => {
                          setTarget({ rackNo: m.rack_no!, focus: { shelf: m.shelf ?? '미지정', boxNo: m.box_no, itemName: m.item_name } })
                          setHoverRack(null); setFocused(false)
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-[#F1F1F0] border-b border-[#F1F1F0] last:border-0"
                      >
                        <div className="text-[12px] font-medium text-[#111111] truncate">
                          {m.item_name}
                          {m._ih && <span className="ml-1.5 font-mono text-[10px] text-[#2F3941]">IH {m._ih}</span>}
                        </div>
                        <div className="text-[11px] text-[#5A666F] mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded bg-[#FCEEF3] text-[#D60051] font-semibold">랙 {m.rack_no}</span>
                          <span className="px-1.5 py-0.5 rounded bg-[#F1F1F0]">선반 {m.shelf ?? '-'}</span>
                          <span className="px-1.5 py-0.5 rounded bg-[#F1F1F0]">박스 {m.box_no ?? '-'}</span>
                          <span className="text-[#8A949C] ml-auto">{m.quantity}개</span>
                        </div>
                      </button>
                    ))}
                    {matches.length > 50 && (
                      <div className="px-3 py-1.5 text-[10px] text-[#8A949C]">상위 50개 위치만 표시</div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        ) : (
          <Input
            placeholder="품명 / IH / 랙 검색"
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="h-8 text-[12px] w-48"
          />
        )}
        <GuestCallout label="자재명·IH 검색 → 랙·선반·박스 위치 표시" />
        {isHub && canEdit && (
          <a href={`/status-cards?center=${encodeURIComponent('자재센터')}`} target="_blank" rel="noopener"
            className="h-8 px-3 inline-flex items-center text-[12px] rounded-md border border-[#E3E1DE] text-[#2F3941] hover:bg-[#F1F1F0]">
            현황표 카드 인쇄 (QR)
          </a>
        )}
        <span className="text-[11px] text-[#8A949C] ml-auto">
          {isHub
            ? target
              ? <span className="text-[#D60051] font-semibold">📍 {target.focus.itemName} → 랙 {target.rackNo} · 선반 {target.focus.shelf} · 박스 {target.focus.boxNo ?? '미지정'} — 깜빡이는 렉을 클릭하세요</span>
              : (search.trim() ? `${matches.length}개 위치 매칭` : `${Object.keys(rackCounts).length}개 렉`)
            : `${filtered.length}개 품목 · ${racks.length}개 랙`}
        </span>
      </div>
      </div>

      {loading ? (
        <div className="text-[12px] text-[#8A949C] py-8 text-center">불러오는 중...</div>
      ) : error ? (
        <div className="text-red-500 text-[12px]">{error}</div>
      ) : isHub ? (
        <WarehouseMap
          counts={rackCounts}
          highlight={highlightRacks}
          blink={blinkRacks}
          onRackClick={(rackNo, label) =>
            setSelectedRack({ rackNo, label, focus: target?.rackNo === rackNo ? target.focus : undefined })}
        />
      ) : racks.length === 0 && noRack.length === 0 ? (
        <div className="text-[12px] text-[#8A949C] py-8 text-center">
          {center} 센터에 등록된 자재 없음
        </div>
      ) : (
        <div className="bg-white rounded-lg border border-[#E3E1DE] p-4">
        <div className="space-y-3">
          {racks.map(rack => {
            const shelvesSorted = Object.entries(rack.shelves)
              .sort(([a], [b]) => a.localeCompare(b, 'ko'))
            return (
              <div
                key={rack.rack_no}
                className="bg-white rounded-lg border border-[rgba(0,0,0,0.08)] overflow-hidden"
              >
                <div className="px-3 py-2 bg-[#F6F6F7] border-b border-[rgba(0,0,0,0.06)] flex items-center gap-2">
                  <span className="text-[12px] font-bold text-[#D60051]">
                    📍 {rack.rack_no}
                  </span>
                  <span className="text-[10px] text-[#8A949C]">
                    {Object.values(rack.shelves).flat().length}개 품목
                  </span>
                </div>
                <div className="p-2">
                  {shelvesSorted.map(([shelfName, shelfItems]) => (
                    <div key={shelfName} className="mb-2 last:mb-0">
                      <div className="text-[10px] text-[#5A666F] font-medium mb-1 px-1">
                        선반 {shelfName}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-1">
                        {shelfItems.map(item => (
                          <ItemChip
                            key={item.id}
                            item={item}
                            onClick={() => setSelected(item)}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}

          {/* 위치 미지정 */}
          {noRack.length > 0 && (
            <div className="bg-white rounded-lg border border-[rgba(0,0,0,0.08)] overflow-hidden">
              <div className="px-3 py-2 bg-[#F6F6F7] border-b border-[rgba(0,0,0,0.06)] flex items-center gap-2">
                <span className="text-[12px] font-bold text-[#8A949C]">📦 위치 미지정</span>
                <span className="text-[10px] text-[#8A949C]">{noRack.length}개 품목</span>
              </div>
              <div className="p-2 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-1">
                {noRack.map(item => (
                  <ItemChip key={item.id} item={item} onClick={() => setSelected(item)} />
                ))}
              </div>
            </div>
          )}
        </div>
        </div>
      )}

      {/* 약도 렉 상세 (선반·박스번호) */}
      {selectedRack && (
        <RackDetailModal
          rackNo={selectedRack.rackNo}
          label={selectedRack.label}
          items={items}
          terminals={terminals}
          focus={selectedRack.focus}
          canEdit={canEdit}
          onBoxClick={b => setSelectedBox({ rackNo: selectedRack.rackNo, shelf: b.shelf, boxNo: b.boxNo })}
          onClose={() => setSelectedRack(null)}
        />
      )}

      {/* 박스 내용물 팝업 — 품목 클릭 시 위에 수정 모달, 닫으면 박스로 복귀 */}
      {selectedBox && (
        <BoxContentModal
          rackNo={selectedBox.rackNo}
          shelf={selectedBox.shelf}
          boxNo={selectedBox.boxNo}
          items={boxItemsOf(items, selectedBox.rackNo, selectedBox.shelf, selectedBox.boxNo)}
          terminals={terminals}
          onItemClick={it => setSelected(it)}
          onClose={() => setSelectedBox(null)}
          markHref={isHub && canEdit && selectedBox.boxNo
            ? `/box?${new URLSearchParams({ rack: selectedBox.rackNo, ...(selectedBox.shelf !== '미지정' ? { shelf: selectedBox.shelf } : {}), box: selectedBox.boxNo })}`
            : null}
        />
      )}

      {selected && (
        <ItemModal
          item={selected}
          items={items}
          canEdit={canEdit}
          location={center}
          onClose={() => setSelected(null)}
          onSaved={() => { setSelected(null); reload(center) }}
          onBoxChanged={async () => {
            const data = await reload(center)
            // 모달에 표시 중인 박스의 최신 수량으로 갱신 → 단말기 IH 추가 즉시 수량 반영
            if (data) setSelected(prev => (prev ? data.find(i => i.id === prev.id) ?? prev : prev))
          }}
        />
      )}
    </div>
  )
}
