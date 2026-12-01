'use client'

import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import * as XLSX from 'xlsx'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Upload, Pencil, ChevronDown, ChevronRight, FileDown, Plus, Send, X } from 'lucide-react'
import type { SessionUser } from '@/lib/session'
import { GUEST_VIEWER } from '@/lib/guestViewer'
import GuestCallout from '@/components/auth/GuestCallout'
import { CENTERS } from '@/constants/centers'
import {
  classifyTerminal, normalizeTrcnId, findTrcnIndex,
  buildPivot, buildCenterPivot, countByCenter,
  DEVICE_ORDER, SUB_ORDER, requestableDevices, TEAMS_ROUTES,
  type TerminalMovement, type DevicePivot, type CenterPivot,
} from '@/lib/terminal'
import { downloadHandover } from '@/lib/handoverExcel'

const HUB = '자재센터'
const NON_HUB_CENTERS = CENTERS.filter(c => c !== HUB)

// ── 날짜 유틸 (KST) ────────────────────────────────────────────────────────────
function kstToday(): string {
  const d = new Date(Date.now() + 9 * 3600000)
  return d.toISOString().slice(0, 10)
}
function dateLabel(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${parseInt(m, 10)}월 ${parseInt(d, 10)}일`
}

async function fetchMovements(params: Record<string, string>): Promise<TerminalMovement[]> {
  const sp = new URLSearchParams(params)
  const r = await fetch(`/api/terminal/movements?${sp.toString()}`)
  const d = await r.json()
  return d.data ?? []
}

// 엑셀 파일 → TRCN_ID 목록 (헤더 행 자동 감지)
function parseExcelFile(file: File): Promise<{ ids: string[]; detected: boolean }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = ev => {
      try {
        const data = new Uint8Array(ev.target!.result as ArrayBuffer)
        const wb = XLSX.read(data, { type: 'array' })
        const ws = wb.Sheets[wb.SheetNames[0]]
        const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' })
        let headerRow = -1
        let col = -1
        for (let i = 0; i < Math.min(aoa.length, 20); i++) {
          const idx = findTrcnIndex(aoa[i])
          if (idx >= 0) { headerRow = i; col = idx; break }
        }
        if (col < 0) { resolve({ ids: [], detected: false }); return }
        const ids: string[] = []
        for (let k = headerRow + 1; k < aoa.length; k++) {
          // 헤더가 여러 줄일 때(예: TRCN_ID / 단말기ID) 서브헤더 셀은 건너뜀
          if (findTrcnIndex([aoa[k][col]]) === 0) continue
          const v = normalizeTrcnId(aoa[k][col])
          if (v) ids.push(v)
        }
        resolve({ ids, detected: true })
      } catch (e) { reject(e) }
    }
    reader.onerror = reject
    reader.readAsArrayBuffer(file)
  })
}

// ══════════════════════════════════════════════════════════════════════════════
// 표시용 공통 컴포넌트
// ══════════════════════════════════════════════════════════════════════════════

function DevicePivotTable({ pivot, title }: { pivot: DevicePivot; title: string }) {
  if (!pivot.rows.length) {
    return (
      <div>
        <div className="text-[12px] font-bold text-[#111111] mb-1.5">{title}</div>
        <div className="text-[11px] text-[#8A949C] py-3 text-center bg-[#F6F6F7] rounded">데이터 없음</div>
      </div>
    )
  }
  return (
    <div>
      <div className="text-[12px] font-bold text-[#111111] mb-1.5">{title}</div>
      <div className="overflow-x-auto rounded border border-[#E3E1DE]">
        <table className="w-full text-[11px] border-collapse">
          <thead>
            <tr className="bg-[#F6F6F7] text-[#5A666F]">
              <th className="px-2 py-1.5 text-left font-semibold border-b border-[#E3E1DE]">종류</th>
              {pivot.subTypes.map(s => (
                <th key={s} className="px-2 py-1.5 text-center font-semibold border-b border-[#E3E1DE]">{s}</th>
              ))}
              <th className="px-2 py-1.5 text-center font-semibold border-b border-[#E3E1DE] bg-[#FCEEF3] text-[#D60051]">합계</th>
            </tr>
          </thead>
          <tbody>
            {pivot.rows.map(r => (
              <tr key={r.device} className="border-b border-[#F1F1F0]">
                <td className="px-2 py-1.5 font-semibold text-[#111111]">{r.device}</td>
                {r.cells.map((c, i) => (
                  <td key={i} className={`px-2 py-1.5 text-center ${c > 0 ? 'text-[#111111]' : 'text-[#D9D9D9]'}`}>
                    {c > 0 ? c : ''}
                  </td>
                ))}
                <td className="px-2 py-1.5 text-center font-bold text-[#D60051]">{r.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function CenterCrossTable({ pivot, date, title, action, showTotals = false }: { pivot: CenterPivot | null; date: string; title: string; action?: React.ReactNode; showTotals?: boolean }) {
  const header = (
    <div className="flex items-center justify-between mb-1.5 gap-2">
      <div className="text-[12px] font-bold text-[#111111]">{title}</div>
      {action}
    </div>
  )
  if (!pivot || !pivot.rows.length) {
    return (
      <div>
        {header}
        <div className="text-[11px] text-[#8A949C] py-3 text-center bg-[#F6F6F7] rounded">데이터 없음</div>
      </div>
    )
  }
  const colTotals = pivot.centers.map((_, i) => pivot.rows.reduce((s, r) => s + r.cells[i], 0))
  const grandTotal = pivot.rows.reduce((s, r) => s + r.total, 0)
  return (
    <div>
      {header}
      <div className="overflow-x-auto">
        <table className="border-collapse text-[12px]">
          <thead>
            <tr>
              <th colSpan={pivot.centers.length + (showTotals ? 2 : 1)}
                  className="px-3 py-1.5 text-center font-bold border border-[#f0c0d0] bg-[#FCEEF3] text-[#D60051]">
                {dateLabel(date)}
              </th>
            </tr>
            <tr>
              <th className="px-2 py-1.5 text-center font-semibold border border-[#E3E1DE] bg-[#F6F6F7] text-[#5A666F] min-w-[80px]">종류</th>
              {pivot.centers.map(c => (
                <th key={c} className="px-2 py-1.5 text-center font-semibold border border-[#E3E1DE] bg-[#F6F6F7] text-[#111111] min-w-[48px]">{c}</th>
              ))}
              {showTotals && (
                <th className="px-2 py-1.5 text-center font-bold border border-[#f0c0d0] bg-[#FCEEF3] text-[#D60051] min-w-[48px]">합계</th>
              )}
            </tr>
          </thead>
          <tbody>
            {pivot.rows.map(r => (
              <tr key={r.rowKey}>
                <td className="px-2.5 py-1.5 text-left font-semibold border border-[#E3E1DE] bg-[#FCEEF3] text-[#D60051]">{r.rowKey}</td>
                {r.cells.map((c, i) => (
                  <td key={i} className={`px-2 py-1.5 text-center border border-[#E3E1DE] ${c > 0 ? 'text-[#111111]' : 'text-[#D9D9D9]'}`}>
                    {c > 0 ? c : ''}
                  </td>
                ))}
                {showTotals && (
                  <td className="px-2 py-1.5 text-center font-bold border border-[#E3E1DE] bg-[#FCEEF3] text-[#D60051]">{r.total}</td>
                )}
              </tr>
            ))}
          </tbody>
          {showTotals && (
            <tfoot>
              <tr>
                <td className="px-2.5 py-1.5 text-left font-bold border border-[#f0c0d0] bg-[#FCEEF3] text-[#D60051]">합계</td>
                {colTotals.map((t, i) => (
                  <td key={i} className="px-2 py-1.5 text-center font-bold border border-[#f0c0d0] bg-[#FCEEF3] text-[#D60051]">{t > 0 ? t : ''}</td>
                ))}
                <td className="px-2 py-1.5 text-center font-bold border border-[#f0c0d0] bg-[#F9CEDB] text-[#D60051]">{grandTotal}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  )
}

function CenterCountList({ rows, field, label }: { rows: TerminalMovement[]; field: 'from_center' | 'to_center'; label: string }) {
  const counts = countByCenter(rows, field)
  if (!counts.length) return null
  return (
    <div className="text-[11px]">
      <div className="text-[#5A666F] font-semibold mb-1">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {counts.map(c => (
          <span key={c.center} className="px-2 py-0.5 rounded bg-[#F1F1F0] text-[#2F3941]">
            {c.center} <b data-guest-blur className="text-[#D60051]">{c.count}</b>
          </span>
        ))}
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════════════
// 업로드 패널
// ══════════════════════════════════════════════════════════════════════════════

function UploadPanel({
  direction, perms, onSaved,
}: {
  direction: 'in' | 'out'
  perms: Perms
  onSaved: () => void
}) {
  const [date, setDate] = useState(kstToday())
  // out: 도착센터 선택 / in: 출발센터 (권한 없으면 본인 센터 고정)
  const selectableCenters = direction === 'out'
    ? NON_HUB_CENTERS
    : (perms.canSelIn ? NON_HUB_CENTERS : [perms.center])
  const [center, setCenter] = useState(selectableCenters[0] ?? '')
  const [ids, setIds] = useState<string[]>([])
  const [fileName, setFileName] = useState('')
  const [manualText, setManualText] = useState('')
  const [notes, setNotes] = useState('')
  const [force, setForce] = useState(false)
  const [dups, setDups] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const classified = useMemo(() => ids.map(id => ({ id, ...classifyTerminal(id) })), [ids])
  const validCount = classified.filter(c => c.device !== '미분류').length
  const invalid = classified.filter(c => c.device === '미분류')

  // 인식된 단말기를 기종(종류/유형)별로 묶어 표시 — 분류가 제대로 되는지 확인용
  const deviceGroups = useMemo(() => {
    const m = new Map<string, { device: string; sub: string; count: number }>()
    for (const c of classified) {
      if (c.device === '미분류') continue
      const key = `${c.device}|${c.sub}`
      const g = m.get(key)
      if (g) g.count++
      else m.set(key, { device: c.device, sub: c.sub, count: 1 })
    }
    return [...m.values()].sort((a, b) =>
      (DEVICE_ORDER.indexOf(a.device) - DEVICE_ORDER.indexOf(b.device)) ||
      (SUB_ORDER.indexOf(a.sub) - SUB_ORDER.indexOf(b.sub)))
  }, [classified])

  const fromCenter = direction === 'out' ? HUB : center
  const toCenter = direction === 'out' ? center : HUB

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setFileName(file.name)
    setMsg(''); setDups(null); setForce(false)
    try {
      const { ids: parsed, detected } = await parseExcelFile(file)
      if (!detected) { setMsg('단말기ID 컬럼을 찾지 못했습니다.'); setIds([]); return }
      setIds(parsed)
    } catch { setMsg('파일 읽기 실패'); setIds([]) }
  }

  function applyManual() {
    const parsed = manualText.split(/[\n,\s]+/).map(normalizeTrcnId).filter(Boolean)
    setIds(parsed); setFileName(''); setMsg(''); setDups(null); setForce(false)
  }

  async function save() {
    if (!validCount) { setMsg('유효한 단말기ID가 없습니다.'); return }
    setBusy(true); setMsg('')
    try {
      const validIds = classified.filter(c => c.device !== '미분류').map(c => c.id)
      // 1차: 중복 확인
      if (dups === null) {
        const r = await fetch('/api/terminal/movements/check', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ direction, upload_date: date, trcn_ids: validIds }),
        })
        const d = await r.json()
        const dl: string[] = d.dups ?? []
        setDups(dl)
        if (dl.length && !force) {
          setMsg(`중복 ${dl.length}건이 있습니다. "중복 무시" 체크 후 다시 저장하세요.`)
          setBusy(false); return
        }
      }
      // 저장
      const r = await fetch('/api/terminal/movements', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          direction, upload_date: date, from_center: fromCenter, to_center: toCenter,
          file_name: fileName || null, notes: notes || null, trcn_ids: validIds, force,
        }),
      })
      const d = await r.json()
      if (d.error) { setMsg(d.error); setBusy(false); return }
      let m = `저장 완료: ${d.inserted}건`
      if (d.unclassified) m += ` · 미분류 제외 ${d.unclassified}건`
      if (d.dups) m += ` · 중복 ${d.dups}건`
      setMsg(m)
      setIds([]); setFileName(''); setManualText(''); setNotes(''); setDups(null); setForce(false)
      if (fileRef.current) fileRef.current.value = ''
      onSaved()
    } catch { setMsg('저장 실패') }
    setBusy(false)
  }

  return (
    <div className="space-y-3 p-3 bg-[#F6F6F7] rounded-lg border border-[#E3E1DE]">
      <div className="flex flex-wrap gap-2 items-end">
        <div>
          <label className="text-[11px] text-[#5A666F] block mb-0.5">{direction === 'out' ? '도착센터' : '출발센터'}</label>
          <Select value={center} onValueChange={v => v !== null && setCenter(v)}>
            <SelectTrigger className="h-8 text-[12px] w-36 bg-white"><SelectValue /></SelectTrigger>
            <SelectContent>
              {selectableCenters.map(c => <SelectItem key={c} value={c} className="text-[12px]">{c}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <label className="text-[11px] text-[#5A666F] block mb-0.5">이동 날짜</label>
          <input type="date" value={date} onChange={e => setDate(e.target.value)}
                 className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2 bg-white" />
        </div>
        <div className="text-[11px] text-[#8A949C]">{fromCenter} → {toCenter}</div>
      </div>

      {/* 엑셀 업로드 */}
      <div>
        <label className="text-[11px] text-[#5A666F] block mb-0.5">엑셀 파일 (.xlsx / .xls)</label>
        <input ref={fileRef} type="file" accept=".xlsx,.xls" onChange={handleFile} className="hidden" />
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" className="h-8 text-[12px] gap-1.5"
                  onClick={() => fileRef.current?.click()}>
            <Upload size={14} strokeWidth={1.9} /> 파일 선택
          </Button>
          <span className="text-[11px] text-[#5A666F] truncate max-w-[220px]">
            {fileName || '선택된 파일 없음'}
          </span>
        </div>
      </div>
      {/* 직접 입력 */}
      <div>
        <label className="text-[11px] text-[#5A666F] block mb-0.5">또는 직접 입력 (줄바꿈/쉼표 구분)</label>
        <textarea value={manualText} onChange={e => setManualText(e.target.value)}
                  rows={2} className="w-full text-[12px] border border-[#E3E1DE] rounded px-2 py-1 bg-white"
                  placeholder="560002215, 445001234 ..." />
        <div className="flex justify-end mt-1.5">
          <Button type="button" variant="outline" className="h-7 text-[12px]" onClick={applyManual}>적용</Button>
        </div>
      </div>

      {ids.length > 0 && (
        <div className="text-[11px] flex flex-wrap gap-3">
          <span className="text-[#2F3941]">유효 <b>{validCount}</b></span>
          {invalid.length > 0 && <span className="text-[#D60051]">미분류 <b>{invalid.length}</b></span>}
          <span className="text-[#8A949C]">전체 {ids.length}</span>
        </div>
      )}
      {deviceGroups.length > 0 && (
        <div className="rounded-md border border-[#E3E1DE] bg-white p-2">
          <div className="text-[11px] font-semibold text-[#111111] mb-1.5">
            인식된 단말기 · 기종별 {validCount}개
          </div>
          <div className="flex flex-wrap gap-1.5">
            {deviceGroups.map(g => (
              <span key={`${g.device}-${g.sub}`}
                    className="px-2 py-0.5 rounded border border-[#E3E1DE] bg-[#F6F6F7] text-[11px] text-[#2F3941]">
                {g.device} <span className="text-[#8A949C]">{g.sub}</span> <b className="text-[#2F3941]">{g.count}</b>
              </span>
            ))}
          </div>
        </div>
      )}
      {invalid.length > 0 && (
        <div className="text-[10px] text-[#8A949C] max-h-20 overflow-y-auto">
          미분류: {invalid.slice(0, 30).map(i => i.id).join(', ')}{invalid.length > 30 ? ' …' : ''}
        </div>
      )}

      <div>
        <label className="text-[11px] text-[#5A666F] block mb-0.5">비고 (선택)</label>
        <Input value={notes} onChange={e => setNotes(e.target.value)} className="h-8 text-[12px] bg-white" placeholder="메모" />
      </div>

      {dups !== null && dups.length > 0 && (
        <div className="flex items-center gap-2 text-[11px]">
          <Checkbox checked={force} onCheckedChange={v => setForce(!!v)} id={`force-${direction}`} />
          <label htmlFor={`force-${direction}`} className="text-[#D60051]">중복 {dups.length}건 무시하고 강제 저장</label>
        </div>
      )}

      <div className="flex items-center gap-2">
        <Button type="button" disabled={busy || !validCount} onClick={save} className="h-8 text-[12px]">
          {busy ? '저장 중…' : '저장'}
        </Button>
        {msg && <span className="text-[11px] text-[#2F3941]">{msg}</span>}
      </div>
    </div>
  )
}

// 추가출고 / 추가입고 — UploadPanel을 모달로 감싼 빠른 업로드
function UploadModal({
  direction, perms, onClose, onSaved,
}: {
  direction: 'in' | 'out'
  perms: Perms
  onClose: () => void
  onSaved: () => void
}) {
  const title = direction === 'out' ? '➕ 추가 출고 업로드' : '➕ 추가 입고 업로드'
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-lg w-[560px] max-w-full my-8" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E3E1DE]">
          <div className="text-[13px] font-bold text-[#111111]">{title}</div>
          <button type="button" onClick={onClose} className="p-1 rounded text-[#5A666F] hover:bg-[#F1F1F0]">
            <X size={16} strokeWidth={2} />
          </button>
        </div>
        <div className="p-4">
          <UploadPanel direction={direction} perms={perms} onSaved={onSaved} />
        </div>
      </div>
    </div>
  )
}

// 단말기 요청 — 본인 센터 고정, 기종 × 단말기 종류 표에서 필요한 칸을 눌러 선택(수량은 자재센터가 결정)
const REQ_SUBS = SUB_ORDER.filter(s => s !== '알 수 없음')
function RequestModal({ center, onClose }: { center: string; onClose: () => void }) {
  const REQ_DEVICES = requestableDevices(center)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [done, setDone] = useState(0) // 발송 완료 건수 → 확인 팝업
  const [sel, setSel] = useState<string[]>([]) // 'B820|승하차'
  const [note, setNote] = useState('')
  const toggle = (k: string) => setSel(p => p.includes(k) ? p.filter(x => x !== k) : [...p, k])
  async function send() {
    const items: Record<string, string[]> = {}
    for (const k of sel) { const [d, s] = k.split('|'); (items[d] ??= []).push(s) }
    setBusy(true); setMsg('')
    try {
      const r = await fetch('/api/terminal/request', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, note }),
      })
      const d = await r.json()
      if (r.ok) { setDone(sel.length); setSel([]); setNote('') }
      else setMsg(d.error || '전송 실패')
    } catch { setMsg('전송 실패') }
    setBusy(false)
  }
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-lg w-[480px] max-w-full my-8" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E3E1DE]">
          <div className="text-[13px] font-bold text-[#111111]">단말기 요청</div>
          <button type="button" onClick={onClose} className="p-1 rounded text-[#5A666F] hover:bg-[#F1F1F0]">
            <X size={16} strokeWidth={2} />
          </button>
        </div>
        <div className="p-4 space-y-3">
          <div className="text-[12px] text-[#5A666F]">요청센터 <span className="ml-1 font-bold text-[#111111]">{center}</span></div>
          <div className="text-[12px] text-[#5A666F]">필요한 기종·단말기 종류 칸을 눌러 선택하세요</div>
          <div className="overflow-x-auto rounded border border-[#E3E1DE]">
            <table className="w-full text-[12px] border-collapse">
              <thead>
                <tr className="bg-[#F6F6F7] text-[#5A666F]">
                  <th className="px-2 py-1.5 text-left font-semibold border-b border-[#E3E1DE]">기종</th>
                  {REQ_SUBS.map(s => <th key={s} className="px-1 py-1.5 font-semibold border-b border-[#E3E1DE] whitespace-nowrap">{s}</th>)}
                </tr>
              </thead>
              <tbody>
                {REQ_DEVICES.map(d => (
                  <tr key={d} className="border-b border-[#F1F1F0] last:border-0">
                    <td className="px-2 py-1 font-semibold text-[#111111] whitespace-nowrap">{d}</td>
                    {REQ_SUBS.map(s => {
                      const k = `${d}|${s}`, on = sel.includes(k)
                      return (
                        <td key={s} className="p-1 text-center">
                          <button type="button" disabled={busy} onClick={() => toggle(k)} aria-pressed={on}
                            aria-label={`${d} ${s}`}
                            className={`w-full h-8 rounded border transition-colors ${on
                              ? 'border-[#D60051] bg-[#FCEEF3] text-[#D60051] font-bold'
                              : 'border-[#E3E1DE] text-transparent hover:border-[#D60051]'}`}>
                            ✓
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Input value={note} onChange={e => setNote(e.target.value)} disabled={busy}
            placeholder="메모 (선택) — 예: 긴급, 고장 교체용" className="h-9 text-[12px]" />
          <Button type="button" disabled={busy || !sel.length} onClick={send}
            className="w-full h-9 text-[12px] gap-1 bg-[#D60051] hover:bg-[#A3003D] text-white">
            <Send size={13} strokeWidth={1.9} /> {sel.length ? `${sel.length}건 Teams로 요청 보내기` : 'Teams로 요청 보내기'}
          </Button>
          {(busy || msg) && <div className="text-[11px] text-[#2F3941]">{busy ? '전송 중…' : msg}</div>}
        </div>
      </div>
      {done > 0 && (
        <div className="fixed inset-0 bg-black/40 z-[60] flex items-center justify-center p-4" onClick={e => e.stopPropagation()}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="req-done-title" className="bg-white rounded-lg w-[320px] max-w-full p-5 text-center">
            <div id="req-done-title" className="text-[14px] font-bold text-[#111111]">Teams 발송 완료</div>
            <div className="mt-2 text-[12px] text-[#5A666F]">{done}건 요청을 자재센터 채팅방으로 보냈습니다.</div>
            <Button type="button" autoFocus onClick={onClose}
              className="mt-4 w-full h-9 text-[12px] bg-[#D60051] hover:bg-[#A3003D] text-white">확인</Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════════════
// 관리(편집/삭제) 패널
// ══════════════════════════════════════════════════════════════════════════════

function ManagePanel({ rows, perms, onChanged, defaultOpen = false }: { rows: TerminalMovement[]; perms: Perms; onChanged: () => void; defaultOpen?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(defaultOpen)
  // 수정 모달
  const [editRec, setEditRec] = useState<TerminalMovement | null>(null)
  const [editTrcn, setEditTrcn] = useState('')
  const [editDevice, setEditDevice] = useState('')
  const [editSub, setEditSub] = useState('')

  // upload_id 별 그룹
  const groups = useMemo(() => {
    const m = new Map<string, TerminalMovement[]>()
    for (const r of rows) {
      if (!m.has(r.upload_id)) m.set(r.upload_id, [])
      m.get(r.upload_id)!.push(r)
    }
    return [...m.entries()]
  }, [rows])

  async function delBatch(uploadId: string) {
    if (!confirm('이 업로드 배치를 삭제할까요?')) return
    setBusy(true)
    await fetch('/api/terminal/movements', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ upload_id: uploadId }),
    })
    setBusy(false); onChanged()
  }
  async function delOne(id: string) {
    setBusy(true)
    await fetch('/api/terminal/movements', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    setBusy(false); onChanged()
  }

  function openEdit(r: TerminalMovement) {
    setEditRec(r); setEditTrcn(r.trcn_id); setEditDevice(r.device_type); setEditSub(r.sub_type)
  }
  async function saveEdit() {
    if (!editRec) return
    setBusy(true)
    await fetch(`/api/terminal/movements/${editRec.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trcn_id: editTrcn, device_type: editDevice, sub_type: editSub }),
    })
    setBusy(false); setEditRec(null); onChanged()
  }

  // 관리자·자재센터는 전체 / 그 외에는 본인 센터가 업로드한 것(in=출발센터, out=도착센터)만 수정·삭제
  const canManage = (r: TerminalMovement) =>
    perms.isAdmin || perms.isJjae ||
    (r.direction === 'in' ? r.from_center : r.to_center) === perms.center ||
    r.uploaded_by === perms.userId

  return (
    <div className="border border-[#E3E1DE] rounded-lg bg-white overflow-hidden">
      {/* 접기/펼치기 헤더 */}
      <button type="button" onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-1.5 px-3 py-2 text-[12px] font-semibold text-[#111111] hover:bg-[#F6F6F7] transition-colors">
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        업로드 내역 <span className="text-[#8A949C] font-normal">({rows.length}건)</span>
      </button>

      {open && (
        <div className="px-2.5 pb-2.5 space-y-2">
          {groups.length === 0 ? (
            <div className="text-[11px] text-[#8A949C] py-3 text-center">관리할 업로드 내역이 없습니다.</div>
          ) : groups.map(([uid, recs]) => {
            const manageable = recs.some(canManage)
            return (
              <div key={uid} className="border border-[#E3E1DE] rounded-lg p-2.5 bg-[#F6F6F7]">
                <div className="flex items-center justify-between mb-1.5">
                  <div className="text-[11px] text-[#2F3941]">
                    {(() => {
                      // 출고는 도착센터, 입고는 출발센터(=실제 단말기를 다룬 센터)
                      const c = recs[0].direction === 'in' ? recs[0].from_center : recs[0].to_center
                      return c ? (
                        <span className="inline-block px-1.5 py-0.5 rounded bg-[#FCEEF3] text-[#D60051] font-semibold mr-1.5">{c}</span>
                      ) : null
                    })()}
                    <b>{recs[0].file_name || '직접입력'}</b> · {recs.length}건 · {recs[0].upload_date}
                  </div>
                  {manageable && (
                    <Button type="button" variant="outline" disabled={busy}
                            className="h-6 text-[10px] text-[#D60051]" onClick={() => delBatch(uid)}>배치 삭제</Button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {recs.slice(0, 60).map(r => (
                    <span key={r.id} className="inline-flex items-center gap-1.5 pl-2 pr-1 py-1 rounded bg-white border border-[#E3E1DE] text-[10px] text-[#2F3941]">
                      <span className="font-mono">{r.trcn_id}</span>
                      <span className="text-[#8A949C]">{r.device_type}/{r.sub_type}</span>
                      {canManage(r) && (
                        <span className="flex items-center gap-0.5">
                          <button type="button" title="수정" disabled={busy} onClick={() => openEdit(r)}
                            className="p-0.5 rounded text-[#2F3941] hover:bg-[#F6F6F7]">
                            <Pencil size={11} strokeWidth={2} />
                          </button>
                          <button type="button" title="삭제" disabled={busy} onClick={() => delOne(r.id)}
                            className="px-1 rounded text-[#D60051] hover:bg-[#FCEEF3] leading-none text-[12px]">×</button>
                        </span>
                      )}
                    </span>
                  ))}
                  {recs.length > 60 && <span className="text-[10px] text-[#8A949C] self-center">+{recs.length - 60}건</span>}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* 수정 모달 */}
      {editRec && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => setEditRec(null)}>
          <div className="bg-white rounded-lg p-4 w-[330px] space-y-3" onClick={e => e.stopPropagation()}>
            <div className="text-[13px] font-bold text-[#111111]">레코드 수정</div>
            <div>
              <label className="text-[11px] text-[#5A666F] block mb-0.5">TRCN_ID</label>
              <Input value={editTrcn} onChange={e => setEditTrcn(e.target.value)} className="h-8 text-[12px]" />
            </div>
            <div className="flex gap-2">
              <div className="flex-1">
                <label className="text-[11px] text-[#5A666F] block mb-0.5">기종</label>
                <Select value={editDevice} onValueChange={v => v !== null && setEditDevice(v)}>
                  <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>{DEVICE_ORDER.map(d => <SelectItem key={d} value={d} className="text-[12px]">{d}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex-1">
                <label className="text-[11px] text-[#5A666F] block mb-0.5">유형</label>
                <Select value={editSub} onValueChange={v => v !== null && setEditSub(v)}>
                  <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>{SUB_ORDER.map(s => <SelectItem key={s} value={s} className="text-[12px]">{s}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex gap-2 justify-end pt-1">
              <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={() => setEditRec(null)}>취소</Button>
              <Button type="button" className="h-8 text-[12px]" disabled={busy} onClick={saveEdit}>저장</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// 업로드 내역 수정/삭제 — ManagePanel을 모달로 감싼 빠른 수정
function ManageModal({
  direction, rows, perms, onClose, onChanged,
}: {
  direction: 'in' | 'out'
  rows: TerminalMovement[]
  perms: Perms
  onClose: () => void
  onChanged: () => void
}) {
  const title = direction === 'out' ? '✏️ 출고 업로드 수정' : '✏️ 입고 업로드 수정'
  return (
    <div className="fixed inset-0 bg-black/40 z-40 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-lg w-[640px] max-w-full my-8" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E3E1DE]">
          <div className="text-[13px] font-bold text-[#111111]">{title}</div>
          <button type="button" onClick={onClose} className="p-1 rounded text-[#5A666F] hover:bg-[#F1F1F0]">
            <X size={16} strokeWidth={2} />
          </button>
        </div>
        <div className="p-4">
          <ManagePanel rows={rows} perms={perms} onChanged={onChanged} defaultOpen />
        </div>
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════════════
// Excel 내보내기
// ══════════════════════════════════════════════════════════════════════════════

function exportHistory(rows: TerminalMovement[], from: string, to: string) {
  const data = rows.map(r => ({
    이동날짜: r.upload_date,
    방향: r.direction === 'out' ? '출고' : '입고',
    출발센터: r.from_center,
    도착센터: r.to_center,
    종류: r.device_type,
    유형: r.sub_type,
    TRCN_ID: r.trcn_id,
    파일명: r.file_name ?? '',
  }))
  const ws = XLSX.utils.json_to_sheet(data)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, '이력')
  XLSX.writeFile(wb, `단말기이력_${from}_${to}.xlsx`)
}

function pivotToAoa(pivot: DevicePivot): unknown[][] {
  const head = ['종류', ...pivot.subTypes, '합계']
  const body = pivot.rows.map(r => [r.device, ...r.cells, r.total])
  return [head, ...body]
}

function exportMonthly(out: TerminalMovement[], inn: TerminalMovement[], daily: DailyRow[], ym: string) {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb,
    XLSX.utils.json_to_sheet(daily.map(d => ({ 날짜: d.date, 출고: d.out, 입고: d.in, 합계: d.out + d.in }))),
    '일별추이')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(pivotToAoa(buildPivot(out))), '기종별_출고')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(pivotToAoa(buildPivot(inn))), '기종별_입고')
  XLSX.utils.book_append_sheet(wb,
    XLSX.utils.json_to_sheet(countByCenter(out, 'to_center').map(c => ({ 센터: c.center, 수량: c.count }))), '센터별_출고')
  XLSX.utils.book_append_sheet(wb,
    XLSX.utils.json_to_sheet(countByCenter(inn, 'from_center').map(c => ({ 센터: c.center, 수량: c.count }))), '센터별_입고')
  XLSX.writeFile(wb, `단말기월간통계_${ym}.xlsx`)
}


// ══════════════════════════════════════════════════════════════════════════════
// 메인
// ══════════════════════════════════════════════════════════════════════════════


// 출고 현황 Teams 발송 모달 — 방향·인천경유·코멘트 입력 후 발송
function TeamsSendModal({ date, onClose, onSent }: { date: string; onClose: () => void; onSent: (msg: string) => void }) {
  const [route, setRoute] = useState<string | null>(null)
  const [via, setVia] = useState(false)
  const [departAt, setDepartAt] = useState('') // 물류 출발시간 HH:MM (선택)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])
  async function send() {
    if (!route) return
    setBusy(true); setMsg('')
    try {
      const r = await fetch('/api/terminal/teams', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, route, via_incheon: via, depart_at: departAt, comment }),
      })
      const d = await r.json()
      if (r.ok) { onSent(`Teams 채팅방으로 출고 현황을 전송했습니다. (방향: ${route}${departAt ? ` · ${departAt} 출발` : ''}${via ? ' · 인천센터 경유' : ''})`); onClose(); return }
      setMsg(d.error || '전송 실패')
    } catch { setMsg('전송 실패') }
    setBusy(false)
  }
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start justify-center p-4 overflow-y-auto" onClick={busy ? undefined : onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="teams-send-title" className="bg-white rounded-lg w-[420px] max-w-full my-8" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E3E1DE]">
          <div id="teams-send-title" className="text-[13px] font-bold text-[#111111]">출고 현황 Teams 발송</div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="닫기" className="p-1 rounded text-[#5A666F] hover:bg-[#F1F1F0]">
            <X size={16} strokeWidth={2} />
          </button>
        </div>
        <div className="p-4 space-y-3">
          <div className="text-[12px] text-[#5A666F]">출고일 <span className="ml-1 font-bold text-[#111111]">{date}</span></div>
          <div className="space-y-1.5">
            <div className="text-[12px] text-[#5A666F]">배송 방향</div>
            <div className="grid grid-cols-2 gap-2">
              {TEAMS_ROUTES.map((rt, i) => (
                <button key={rt} type="button" autoFocus={i === 0} disabled={busy} onClick={() => setRoute(rt)} aria-pressed={route === rt}
                  className={`h-9 rounded border text-[12px] transition-colors ${route === rt
                    ? 'border-[#D60051] bg-[#FCEEF3] text-[#D60051] font-bold'
                    : 'border-[#E3E1DE] text-[#2F3941] hover:border-[#D60051]'}`}>
                  {rt}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 text-[12px]">
            <label className="flex items-center gap-2 text-[#5A666F]">
              물류 출발시간
              <input type="time" value={departAt} onChange={e => setDepartAt(e.target.value)} disabled={busy}
                className="h-8 rounded border border-[#E3E1DE] px-2 text-[12px] text-[#111111] focus:outline-none focus:border-[#D60051]" />
            </label>
            <span className="flex items-center gap-1.5">
              <Checkbox checked={via} onCheckedChange={v => setVia(!!v)} id="teams-via-incheon" disabled={busy} />
              <label htmlFor="teams-via-incheon" className="text-[#2F3941] cursor-pointer">인천센터 경유</label>
            </span>
          </div>
          <textarea value={comment} onChange={e => setComment(e.target.value)} disabled={busy} rows={3} maxLength={500}
            placeholder="코멘트 (선택) — 카드에 함께 표시됩니다"
            className="w-full rounded border border-[#E3E1DE] px-2.5 py-2 text-[12px] resize-y focus:outline-none focus:border-[#D60051]" />
          <Button type="button" disabled={busy || !route} onClick={send}
            className="w-full h-9 text-[12px] gap-1 bg-[#D60051] hover:bg-[#A3003D] text-white">
            <Send size={13} strokeWidth={1.9} /> {busy ? '전송 중…' : route ? `${route} 방향으로 발송` : '방향을 선택하세요'}
          </Button>
          {msg && <div className="text-[11px] text-[#D60051]">{msg}</div>}
        </div>
      </div>
    </div>
  )
}

interface Perms {
  userId: string
  center: string
  isAdmin: boolean
  isJjae: boolean
  canUpOut: boolean
  canUpIn: boolean
  canSelIn: boolean
}
interface DailyRow { date: string; out: number; in: number }

export default function BusTerminalContent({ user }: { user: SessionUser }) {
  const center = user.assigned_center ?? user.center
  const perms: Perms = useMemo(() => {
    const isAdmin = user.role === 'admin'
    const isJjae = center === HUB
    const isBrowse = user.id === GUEST_VIEWER.id // 둘러보기: 버튼 노출용(클릭은 로그인 팝업이 가로챔)
    return {
      userId: user.id, center, isAdmin, isJjae,
      canUpOut: isAdmin || (isJjae && user.role !== 'guest') || isBrowse,
      canUpIn: user.role !== 'guest' || isBrowse,
      canSelIn: isAdmin || isJjae,
    }
  }, [user, center])

  return (
    <div className="space-y-4">
      <Tabs defaultValue="today">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="today" className="text-[12px]">오늘의 현황</TabsTrigger>
          <TabsTrigger value="repair" className="text-[12px]">수리완료 출고대기</TabsTrigger>
          <TabsTrigger value="monthly" className="text-[12px]">월간 현황</TabsTrigger>
          <TabsTrigger value="history" className="text-[12px]">이력 조회</TabsTrigger>
          <TabsTrigger value="cert" className="text-[12px]">인수인계증</TabsTrigger>
          {perms.isAdmin && <TabsTrigger value="admin" className="text-[12px]">관리</TabsTrigger>}
        </TabsList>

        <TabsContent value="today" className="mt-4"><TodayTab perms={perms} /></TabsContent>
        <TabsContent value="repair" className="mt-4"><RepairPoolTab perms={perms} /></TabsContent>
        <TabsContent value="monthly" className="mt-4"><MonthlyTab /></TabsContent>
        <TabsContent value="history" className="mt-4"><HistoryTab /></TabsContent>
        <TabsContent value="cert" className="mt-4"><CertTab perms={perms} /></TabsContent>
        {perms.isAdmin && <TabsContent value="admin" className="mt-4"><AdminTab /></TabsContent>}
      </Tabs>
    </div>
  )
}

// ── 탭: 수리완료 출고대기 ─────────────────────────────────────────────────────
// 수리센터 연동으로 자재센터에 귀속된 버스단말기를 선택해 타센터로 출고.
// 출고는 기존 /api/terminal/movements(out) 재사용 → 도착센터 보유현황 자동 등록 + 푸시.
type PoolItem = { ih_code: string; device_type: string; sub_type: string; repair_date: string; worker: string | null }

function RepairPoolTab({ perms }: { perms: Perms }) {
  const [items, setItems] = useState<PoolItem[]>([])
  const [loading, setLoading] = useState(true)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [center, setCenter] = useState(NON_HUB_CENTERS[0] ?? '')
  const [date, setDate] = useState(kstToday())
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const r = await fetch('/api/terminal/repair-pool')
      const d = await r.json()
      setItems(d.data ?? [])
      setSel(new Set())
    } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const allSelected = items.length > 0 && sel.size === items.length
  const selUnclassified = useMemo(
    () => items.filter(i => sel.has(i.ih_code) && i.device_type === '미분류').length, [items, sel])

  function toggle(ih: string) {
    setSel(prev => { const n = new Set(prev); if (n.has(ih)) n.delete(ih); else n.add(ih); return n })
  }
  function toggleAll() {
    setSel(allSelected ? new Set() : new Set(items.map(i => i.ih_code)))
  }

  async function ship() {
    if (!sel.size) { setMsg('출고할 단말기를 선택하세요.'); return }
    if (!center) { setMsg('도착센터를 선택하세요.'); return }
    setBusy(true); setMsg('')
    try {
      const r = await fetch('/api/terminal/movements', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          direction: 'out', upload_date: date,
          from_center: HUB, to_center: center,
          file_name: '수리완료출고', notes: '수리완료 출고대기 → 출고',
          trcn_ids: [...sel], force: false,
        }),
      })
      const d = await r.json()
      if (d.error) { setMsg(d.error); setBusy(false); return }
      let m = `${center}로 출고 완료: ${d.inserted}건`
      if (d.unclassified) m += ` · 미분류 제외 ${d.unclassified}건`
      if (d.dups) m += ` · 중복 ${d.dups}건`
      setMsg(m)
      await load()
    } catch { setMsg('출고 실패') }
    setBusy(false)
  }

  return (
    <div className="space-y-3">
      <div className="text-[12px] text-[#5A666F]">
        수리센터에서 수리완료되어 <b className="text-[#111111]">자재센터로 귀속</b>된 버스단말기입니다.
        선택 후 도착센터로 출고하면 해당 센터 보유현황에 자동 등록됩니다.
      </div>

      {perms.canUpOut && (
        <div className="flex flex-wrap gap-2 items-end p-3 bg-[#F6F6F7] rounded-lg border border-[#E3E1DE]">
          <div>
            <label className="text-[11px] text-[#5A666F] block mb-0.5">도착센터</label>
            <Select value={center} onValueChange={v => v !== null && setCenter(v)}>
              <SelectTrigger className="h-8 text-[12px] w-36 bg-white"><SelectValue /></SelectTrigger>
              <SelectContent>
                {NON_HUB_CENTERS.map(c => <SelectItem key={c} value={c} className="text-[12px]">{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-[11px] text-[#5A666F] block mb-0.5">출고 날짜</label>
            <input type="date" value={date} onChange={e => setDate(e.target.value)}
                   className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2 bg-white" />
          </div>
          <div className="text-[11px] text-[#8A949C]">{HUB} → {center}</div>
          <Button type="button" disabled={busy || !sel.size} onClick={ship} className="h-8 text-[12px] gap-1.5">
            <Send size={14} strokeWidth={1.9} /> {busy ? '출고 중…' : `선택 ${sel.size}건 출고`}
          </Button>
          {selUnclassified > 0 && (
            <span className="text-[11px] text-[#D60051]">미분류 {selUnclassified}건은 출고 시 제외됩니다.</span>
          )}
          {msg && <span className="text-[11px] text-[#2F3941]">{msg}</span>}
        </div>
      )}

      {loading ? (
        <div className="text-[12px] text-[#8A949C] py-6 text-center">불러오는 중…</div>
      ) : items.length === 0 ? (
        <div className="text-[12px] text-[#8A949C] py-6 text-center bg-[#F6F6F7] rounded">
          출고대기 중인 수리완료 단말기가 없습니다.
        </div>
      ) : (
        <div className="overflow-x-auto rounded border border-[#E3E1DE]">
          <table className="w-full text-[12px] border-collapse">
            <thead>
              <tr className="bg-[#F6F6F7] text-[#5A666F]">
                {perms.canUpOut && (
                  <th className="px-2 py-2 w-8 text-center border-b border-[#E3E1DE]">
                    <Checkbox checked={allSelected} onCheckedChange={toggleAll} />
                  </th>
                )}
                <th className="px-3 py-2 text-left font-medium border-b border-[#E3E1DE]">단말기 IH</th>
                <th className="px-3 py-2 text-left font-medium border-b border-[#E3E1DE]">기종</th>
                <th className="px-3 py-2 text-left font-medium border-b border-[#E3E1DE]">유형</th>
                <th className="px-3 py-2 text-left font-medium border-b border-[#E3E1DE]">수리완료일</th>
                <th className="px-3 py-2 text-left font-medium border-b border-[#E3E1DE]">담당자</th>
              </tr>
            </thead>
            <tbody>
              {items.map(it => {
                const checked = sel.has(it.ih_code)
                return (
                  <tr key={it.ih_code}
                      className={`border-b border-[#F1F1F0] ${checked ? 'bg-[#FCEEF3]' : ''} ${perms.canUpOut ? 'cursor-pointer hover:bg-[#F6F6F7]' : ''}`}
                      onClick={() => perms.canUpOut && toggle(it.ih_code)}>
                    {perms.canUpOut && (
                      <td className="px-2 py-1.5 text-center" onClick={e => e.stopPropagation()}>
                        <Checkbox checked={checked} onCheckedChange={() => toggle(it.ih_code)} />
                      </td>
                    )}
                    <td className="px-3 py-1.5 font-mono text-[#111111]">{it.ih_code}</td>
                    <td className="px-3 py-1.5">
                      {it.device_type === '미분류'
                        ? <span className="text-[#D60051]">미분류</span>
                        : <span className="text-[#111111]">{it.device_type}</span>}
                    </td>
                    <td className="px-3 py-1.5 text-[#5A666F]">{it.sub_type}</td>
                    <td className="px-3 py-1.5 text-[#5A666F]">{it.repair_date}</td>
                    <td className="px-3 py-1.5 text-[#5A666F]">{it.worker ?? '-'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="text-[11px] text-[#8A949C]">
        총 {items.length}건 대기 중{perms.canUpOut && sel.size > 0 ? ` · ${sel.size}건 선택됨` : ''}
      </div>
    </div>
  )
}

// ── 탭1: 오늘의 현황 ──────────────────────────────────────────────────────────
function TodayTab({ perms }: { perms: Perms }) {
  const [date, setDate] = useState(kstToday())
  const [out, setOut] = useState<TerminalMovement[]>([])
  const [inn, setInn] = useState<TerminalMovement[]>([])
  const [loading, setLoading] = useState(true)
  const [modalDir, setModalDir] = useState<'in' | 'out' | null>(null)
  const [manageDir, setManageDir] = useState<'in' | 'out' | null>(null)
  const [requestOpen, setRequestOpen] = useState(false)
  const [teamsMsg, setTeamsMsg] = useState('')
  const [teamsOpen, setTeamsOpen] = useState(false) // 출고 현황 Teams 발송 모달

  const load = useCallback(async () => {
    setLoading(true)
    const [o, i] = await Promise.all([
      fetchMovements({ direction: 'out', date }),
      fetchMovements({ direction: 'in', date }),
    ])
    setOut(o); setInn(i); setLoading(false)
  }, [date])

  useEffect(() => { load() }, [load])

  const outCenterPivot = useMemo(() => buildCenterPivot(out, 'out'), [out])
  const inCenterPivot = useMemo(() => buildCenterPivot(inn, 'in'), [inn])

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-lg border border-[#E3E1DE] p-3">
        <div className="flex items-center gap-2">
          <input type="date" value={date} onChange={e => setDate(e.target.value)}
                 className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2" />
          <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={load}>새로고침</Button>
          <GuestCallout label="날짜 선택 → 그날의 출고·입고 현황 조회" />
          <span className="text-[11px] text-[#8A949C] ml-auto">출고 <span data-guest-blur>{out.length}</span> · 입고 <span data-guest-blur>{inn.length}</span></span>
        </div>
      </div>

      {loading ? (
        <div className="text-[12px] text-[#8A949C] py-8 text-center">불러오는 중…</div>
      ) : (
        <>
          <div className="grid md:grid-cols-2 gap-5">
            <div className="bg-white rounded-lg border border-[#E3E1DE] p-4 space-y-3">
              <CenterCrossTable pivot={outCenterPivot} date={date} title="📤 센터별 출고 현황"
                action={(perms.isAdmin || perms.isJjae) ? (
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    <Button type="button" variant="outline" className="h-7 text-[11px] gap-1"
                      onClick={() => setModalDir('out')} title="출고 데이터 추가 업로드">
                      <Plus size={13} strokeWidth={2.2} /> 추가출고
                    </Button>
                    <Button type="button" variant="outline" className="h-7 text-[11px] gap-1"
                      disabled={!out.length} onClick={() => setManageDir('out')} title="출고 업로드 수정/삭제">
                      <Pencil size={12} strokeWidth={1.9} /> 수정
                    </Button>
                    <Button type="button" variant="outline" className="h-7 text-[11px] gap-1"
                      disabled={!out.length} onClick={() => { setTeamsMsg(''); setTeamsOpen(true) }}
                      title="방향·코멘트 입력 후 Teams 채팅방으로 출고 현황 전송">
                      <Send size={12} strokeWidth={1.9} /> Teams
                    </Button>
                    <GuestCallout side="left" label="출고 추가·수정 / 현장센터 팀즈 발송" />
                  </div>
                ) : undefined}
              />
              {teamsMsg && <div className="text-[11px] text-[#2F3941]">{teamsMsg}</div>}
              <DevicePivotTable pivot={buildPivot(out)} title="출고 기종별" />
              <CenterCountList rows={out} field="to_center" label="출고 센터별" />
            </div>
            <div className="bg-white rounded-lg border border-[#E3E1DE] p-4 space-y-3">
              <CenterCrossTable pivot={inCenterPivot} date={date} title="📥 센터별 입고 현황" showTotals
                action={
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    {perms.canUpIn && (
                      <Button type="button" variant="outline" className="h-7 text-[11px] gap-1"
                        onClick={() => setRequestOpen(true)} title="본인 센터로 단말기 요청 (Teams 발송)">
                        <Send size={12} strokeWidth={1.9} /> 단말기 요청
                      </Button>
                    )}
                    {(perms.isAdmin || perms.isJjae) && (
                      <Button type="button" variant="outline" className="h-7 text-[11px] gap-1"
                        onClick={() => setModalDir('in')} title="입고 데이터 추가 업로드">
                        <Plus size={13} strokeWidth={2.2} /> 추가입고
                      </Button>
                    )}
                    {perms.canUpIn && (
                      <Button type="button" variant="outline" className="h-7 text-[11px] gap-1"
                        disabled={!inn.length} onClick={() => setManageDir('in')} title="입고 업로드 수정/삭제">
                        <Pencil size={12} strokeWidth={1.9} /> 수정
                      </Button>
                    )}
                    <Button type="button" variant="outline" className="h-7 text-[11px] gap-1"
                      disabled={!inn.length}
                      onClick={() => {
                        const isHub = perms.center === HUB
                        const certRows = isHub ? inn : inn.filter(r => r.from_center === perms.center)
                        if (!certRows.length) return
                        const fromC = isHub ? '타센터' : perms.center
                        downloadHandover(certRows, fromC, HUB, date, '', isHub ? 'from' : null)
                      }}>
                      <FileDown size={13} strokeWidth={1.9} /> 인수인계증
                    </Button>
                    <GuestCallout side="left" label="입고 추가·수정 / 인수인계증 엑셀 자동생성" />
                  </div>
                }
              />
              <DevicePivotTable pivot={buildPivot(inn)} title="입고 기종별" />
              <CenterCountList rows={inn} field="from_center" label="입고 센터별" />
            </div>
          </div>

          {modalDir && (
            <UploadModal direction={modalDir} perms={perms}
              onClose={() => setModalDir(null)} onSaved={load} />
          )}
          {requestOpen && <RequestModal center={perms.center} onClose={() => setRequestOpen(false)} />}
          {teamsOpen && <TeamsSendModal date={date} onClose={() => setTeamsOpen(false)} onSent={setTeamsMsg} />}
          {manageDir && (
            <ManageModal direction={manageDir} rows={manageDir === 'out' ? out : inn}
              perms={perms} onClose={() => setManageDir(null)} onChanged={load} />
          )}

          {(perms.canUpOut || perms.canUpIn) && (
            <div className="grid md:grid-cols-2 gap-5 pt-2">
              {perms.canUpOut && (
                <div className="bg-white rounded-lg border border-[#E3E1DE] p-4 space-y-2">
                  <div className="text-[12px] font-bold text-[#111111]">📤 출고 업로드</div>
                  <UploadPanel direction="out" perms={perms} onSaved={load} />
                  <ManagePanel rows={out} perms={perms} onChanged={load} />
                </div>
              )}
              {perms.canUpIn && (
                <div className={`bg-white rounded-lg border border-[#E3E1DE] p-4 space-y-2${perms.canUpOut ? '' : ' md:col-start-2'}`}>
                  <div className="text-[12px] font-bold text-[#111111]">📥 입고 업로드</div>
                  <UploadPanel direction="in" perms={perms} onSaved={load} />
                  <ManagePanel rows={inn} perms={perms} onChanged={load} />
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

// ── 탭2: 월간 현황 ────────────────────────────────────────────────────────────
function MonthlyTab() {
  const now = new Date(Date.now() + 9 * 3600000)
  const [year, setYear] = useState(now.getUTCFullYear())
  const [month, setMonth] = useState(now.getUTCMonth() + 1)
  const [out, setOut] = useState<TerminalMovement[]>([])
  const [inn, setInn] = useState<TerminalMovement[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    const first = `${year}-${String(month).padStart(2, '0')}-01`
    const lastDay = new Date(year, month, 0).getDate()
    const last = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
    const [o, i] = await Promise.all([
      fetchMovements({ direction: 'out', from: first, to: last, limit: '10000' }),
      fetchMovements({ direction: 'in', from: first, to: last, limit: '10000' }),
    ])
    setOut(o); setInn(i); setLoading(false)
  }, [year, month])

  useEffect(() => { load() }, [load])

  const daily: DailyRow[] = useMemo(() => {
    const m = new Map<string, { out: number; in: number }>()
    for (const r of out) { const e = m.get(r.upload_date) ?? { out: 0, in: 0 }; e.out++; m.set(r.upload_date, e) }
    for (const r of inn) { const e = m.get(r.upload_date) ?? { out: 0, in: 0 }; e.in++; m.set(r.upload_date, e) }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, v]) => ({ date, out: v.out, in: v.in }))
  }, [out, inn])

  const years = [now.getUTCFullYear() - 2, now.getUTCFullYear() - 1, now.getUTCFullYear(), now.getUTCFullYear() + 1]

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-lg border border-[#E3E1DE] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={String(year)} onValueChange={v => v !== null && setYear(Number(v))}>
            <SelectTrigger className="h-8 text-[12px] w-24"><SelectValue /></SelectTrigger>
            <SelectContent>{years.map(y => <SelectItem key={y} value={String(y)} className="text-[12px]">{y}년</SelectItem>)}</SelectContent>
          </Select>
          <Select value={String(month)} onValueChange={v => v !== null && setMonth(Number(v))}>
            <SelectTrigger className="h-8 text-[12px] w-20"><SelectValue /></SelectTrigger>
            <SelectContent>{Array.from({ length: 12 }, (_, i) => i + 1).map(m => <SelectItem key={m} value={String(m)} className="text-[12px]">{m}월</SelectItem>)}</SelectContent>
          </Select>
          <Button type="button" variant="outline" className="h-8 text-[12px]"
                  disabled={!out.length && !inn.length}
                  onClick={() => exportMonthly(out, inn, daily, `${year}${String(month).padStart(2, '0')}`)}>
            엑셀 내보내기
          </Button>
          <span className="text-[11px] text-[#8A949C] ml-auto">출고 <span data-guest-blur>{out.length}</span> · 입고 <span data-guest-blur>{inn.length}</span></span>
        </div>
      </div>

      {loading ? (
        <div className="text-[12px] text-[#8A949C] py-8 text-center">불러오는 중…</div>
      ) : (
        <>
          <div className="bg-white rounded-lg border border-[#E3E1DE] p-4">
            <div className="text-[12px] font-bold text-[#111111] mb-1.5">일별 추이</div>
            {daily.length ? (
              <div className="overflow-x-auto rounded border border-[#E3E1DE]">
                <table className="w-full text-[11px]">
                  <thead><tr className="bg-[#F6F6F7] text-[#5A666F]">
                    <th className="px-2 py-1.5 text-left font-semibold">날짜</th>
                    <th className="px-2 py-1.5 text-right font-semibold">출고</th>
                    <th className="px-2 py-1.5 text-right font-semibold">입고</th>
                    <th className="px-2 py-1.5 text-right font-semibold">합계</th>
                  </tr></thead>
                  <tbody>{daily.map(d => (
                    <tr key={d.date} className="border-t border-[#F1F1F0]">
                      <td className="px-2 py-1.5 text-[#111111]">{d.date}</td>
                      <td className="px-2 py-1.5 text-right text-[#2F3941]">{d.out}</td>
                      <td className="px-2 py-1.5 text-right text-[#0C7A57]">{d.in}</td>
                      <td className="px-2 py-1.5 text-right font-bold text-[#D60051]">{d.out + d.in}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <div className="text-[11px] text-[#8A949C] py-3 text-center bg-[#F6F6F7] rounded">데이터 없음</div>}
          </div>
          <div className="grid md:grid-cols-2 gap-5">
            <div className="bg-white rounded-lg border border-[#E3E1DE] p-4">
              <DevicePivotTable pivot={buildPivot(out)} title="기종별 출고" />
            </div>
            <div className="bg-white rounded-lg border border-[#E3E1DE] p-4">
              <DevicePivotTable pivot={buildPivot(inn)} title="기종별 입고" />
            </div>
          </div>
        </>
      )}
    </div>
  )
}

// ── 탭3: 이력 조회 ────────────────────────────────────────────────────────────
function HistoryTab() {
  const today = kstToday()
  const ago = new Date(Date.now() + 9 * 3600000 - 30 * 86400000).toISOString().slice(0, 10)
  const [from, setFrom] = useState(ago)
  const [to, setTo] = useState(today)
  const [dir, setDir] = useState('전체')
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState<TerminalMovement[]>([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const params: Record<string, string> = { from, to, limit: '3000' }
    if (dir === '출고') params.direction = 'out'
    if (dir === '입고') params.direction = 'in'
    setRows(await fetchMovements(params)); setLoading(false)
  }, [from, to, dir])

  useEffect(() => { load() }, [load])

  const filtered = useMemo(() => {
    if (!search.trim()) return rows
    const q = search.toLowerCase()
    return rows.filter(r =>
      [r.trcn_id, r.from_center, r.to_center, r.device_type, r.sub_type, r.file_name ?? '']
        .some(v => String(v).toLowerCase().includes(q)))
  }, [rows, search])

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-lg border border-[#E3E1DE] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2" />
          <span className="text-[#8A949C]">~</span>
          <input type="date" value={to} onChange={e => setTo(e.target.value)} className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2" />
          <Select value={dir} onValueChange={v => v !== null && setDir(v)}>
            <SelectTrigger className="h-8 text-[12px] w-24"><SelectValue /></SelectTrigger>
            <SelectContent>
              {['전체', '출고', '입고'].map(d => <SelectItem key={d} value={d} className="text-[12px]">{d}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={load}>조회</Button>
          <Input placeholder="검색 (ID/센터/종류)" value={search} onChange={e => setSearch(e.target.value)} className="h-8 text-[12px] w-44" />
          <Button type="button" variant="outline" className="h-8 text-[12px]" disabled={!filtered.length}
                  onClick={() => exportHistory(filtered, from, to)}>엑셀</Button>
          <span className="text-[11px] text-[#8A949C] ml-auto">{filtered.length}건</span>
        </div>
      </div>

      {loading ? (
        <div className="text-[12px] text-[#8A949C] py-8 text-center">불러오는 중…</div>
      ) : (
        <div className="bg-white rounded-lg border border-[#E3E1DE] p-4">
        <div className="overflow-x-auto rounded border border-[#E3E1DE]">
          <table className="w-full text-[11px]">
            <thead><tr className="bg-[#F6F6F7] text-[#5A666F]">
              <th className="px-2 py-1.5 text-left font-semibold">날짜</th>
              <th className="px-2 py-1.5 text-left font-semibold">방향</th>
              <th className="px-2 py-1.5 text-left font-semibold">출발</th>
              <th className="px-2 py-1.5 text-left font-semibold">도착</th>
              <th className="px-2 py-1.5 text-left font-semibold">종류</th>
              <th className="px-2 py-1.5 text-left font-semibold">유형</th>
              <th className="px-2 py-1.5 text-left font-semibold">TRCN_ID</th>
            </tr></thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={7} className="px-2 py-6 text-center text-[#8A949C]">데이터 없음</td></tr>
              ) : filtered.slice(0, 1000).map(r => (
                <tr key={r.id} className="border-t border-[#F1F1F0]">
                  <td className="px-2 py-1.5 text-[#2F3941]">{r.upload_date}</td>
                  <td className={`px-2 py-1.5 ${r.direction === 'out' ? 'text-[#2F3941]' : 'text-[#0C7A57]'}`}>{r.direction === 'out' ? '출고' : '입고'}</td>
                  <td className="px-2 py-1.5 text-[#2F3941]">{r.from_center}</td>
                  <td className="px-2 py-1.5 text-[#2F3941]">{r.to_center}</td>
                  <td className="px-2 py-1.5 text-[#111111]">{r.device_type}</td>
                  <td className="px-2 py-1.5 text-[#5A666F]">{r.sub_type}</td>
                  <td className="px-2 py-1.5 font-mono text-[#2F3941]">{r.trcn_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length > 1000 && <div className="text-[10px] text-[#8A949C] p-2 text-center">상위 1000건만 표시 (엑셀로 전체 내보내기)</div>}
        </div>
        </div>
      )}
    </div>
  )
}

// ── 탭4: 인수인계증 ───────────────────────────────────────────────────────────
function CertTab({ perms }: { perms: Perms }) {
  const [date, setDate] = useState(kstToday())
  const [dir, setDir] = useState<'in' | 'out'>(perms.isJjae ? 'out' : 'in')
  const [centerFilter, setCenterFilter] = useState(perms.isAdmin || perms.isJjae ? '전체' : perms.center)
  const [notes, setNotes] = useState('')
  const [rows, setRows] = useState<TerminalMovement[]>([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    let r = await fetchMovements({ direction: dir, date })
    if (centerFilter !== '전체') {
      const field = dir === 'out' ? 'to_center' : 'from_center'
      r = r.filter(x => x[field] === centerFilter)
    }
    setRows(r); setLoading(false)
  }, [date, dir, centerFilter])

  useEffect(() => { load() }, [load])

  function download() {
    const fromC = dir === 'out' ? HUB : (centerFilter === '전체' ? '타센터' : centerFilter)
    const toC = dir === 'out' ? (centerFilter === '전체' ? '타센터' : centerFilter) : HUB
    const perCenter = centerFilter === '전체' ? (dir === 'out' ? 'to' : 'from') : null
    downloadHandover(rows, fromC, toC, date, notes, perCenter)
  }

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-lg border border-[#E3E1DE] p-3 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" value={date} onChange={e => setDate(e.target.value)} className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2" />
          <Select value={dir} onValueChange={v => v !== null && setDir(v as 'in' | 'out')}>
            <SelectTrigger className="h-8 text-[12px] w-24"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="out" className="text-[12px]">출고</SelectItem>
              <SelectItem value="in" className="text-[12px]">입고</SelectItem>
            </SelectContent>
          </Select>
          <Select value={centerFilter} onValueChange={v => v !== null && setCenterFilter(v)}>
            <SelectTrigger className="h-8 text-[12px] w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              {['전체', ...NON_HUB_CENTERS].map(c => <SelectItem key={c} value={c} className="text-[12px]">{c}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={load}>조회</Button>
          <Button type="button" className="h-8 text-[12px]" disabled={!rows.length} onClick={download}>인수인계증 다운로드</Button>
          <span className="text-[11px] text-[#8A949C] ml-auto">{rows.length}건</span>
        </div>
        <Input placeholder="비고 (선택)" value={notes} onChange={e => setNotes(e.target.value)} className="h-8 text-[12px] max-w-md" />
      </div>

      {loading ? (
        <div className="text-[12px] text-[#8A949C] py-8 text-center">불러오는 중…</div>
      ) : (
        <div className="bg-white rounded-lg border border-[#E3E1DE] p-4">
          <DevicePivotTable pivot={buildPivot(rows)} title={`${dir === 'out' ? '출고' : '입고'} · ${centerFilter} · ${dateLabel(date)}`} />
        </div>
      )}
    </div>
  )
}

// ── 탭5: 관리 (모뎀·미분류 재분류) ───────────────────────────────────────────────────
interface ReclassChange { id: string; trcn_id: string; old_device: string; old_sub: string; new_device: string; new_sub: string }
function AdminTab() {
  const [changes, setChanges] = useState<ReclassChange[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  async function preview() {
    setBusy(true); setMsg('')
    const r = await fetch('/api/terminal/reclassify')
    const d = await r.json()
    setChanges(d.changes ?? []); setBusy(false)
  }
  async function apply() {
    if (!changes?.length) return
    setBusy(true); setMsg('')
    const r = await fetch('/api/terminal/reclassify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes: changes.map(c => ({ id: c.id, device_type: c.new_device, sub_type: c.new_sub })) }),
    })
    const d = await r.json()
    setMsg(`적용 ${d.updated}건${d.failed ? ` · 실패 ${d.failed}건` : ''}`)
    setChanges(null); setBusy(false)
  }

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-lg border border-[#E3E1DE] p-3 space-y-3">
        <div className="text-[12px] text-[#5A666F]">「모뎀」·「미분류」로 저장된 단말기를 현재 분류 규칙으로 재분류합니다. (B820 등 신규 기종 반영)</div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" className="h-8 text-[12px]" disabled={busy} onClick={preview}>미리보기</Button>
          {changes && changes.length > 0 && (
            <Button type="button" className="h-8 text-[12px]" disabled={busy} onClick={apply}>{changes.length}건 일괄 변경</Button>
          )}
          {msg && <span className="text-[11px] text-[#2F3941]">{msg}</span>}
        </div>
      </div>
      {changes && (
        changes.length === 0 ? (
          <div className="text-[11px] text-[#8A949C]">변경할 항목이 없습니다.</div>
        ) : (
          <div className="bg-white rounded-lg border border-[#E3E1DE] p-4">
          <div className="overflow-x-auto rounded border border-[#E3E1DE] max-h-96">
            <table className="w-full text-[11px]">
              <thead><tr className="bg-[#F6F6F7] text-[#5A666F]">
                <th className="px-2 py-1.5 text-left font-semibold">TRCN_ID</th>
                <th className="px-2 py-1.5 text-left font-semibold">기존</th>
                <th className="px-2 py-1.5 text-left font-semibold">변경</th>
              </tr></thead>
              <tbody>{changes.slice(0, 500).map(c => (
                <tr key={c.id} className="border-t border-[#F1F1F0]">
                  <td className="px-2 py-1.5 font-mono text-[#2F3941]">{c.trcn_id}</td>
                  <td className="px-2 py-1.5 text-[#8A949C]">{c.old_device}/{c.old_sub}</td>
                  <td className="px-2 py-1.5 text-[#D60051] font-semibold">{c.new_device}/{c.new_sub}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          </div>
        )
      )}
    </div>
  )
}
