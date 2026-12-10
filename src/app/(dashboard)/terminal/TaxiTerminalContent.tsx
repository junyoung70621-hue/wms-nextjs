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
import {
  Upload, Pencil, ChevronDown, ChevronRight, Wrench, PackageCheck,
  Truck, PackageX, X, Ban, Send, Download, RotateCcw, Package, Mail,
} from 'lucide-react'
import type { SessionUser } from '@/lib/session'
import GuestCallout from '@/components/auth/GuestCallout'
import TaxiAdminTab from './TaxiAdminTab'
import { PerformanceTab, ConfirmTab, DayCloseTable, LiveStatusSheet } from './TaxiReportTabs'
import { FixDialog, RestoreDialog, MaterialsDialog, type FixRow } from './TaxiHoldingsEdit'
import { DayCloseDialog } from './TaxiDayClose'
import {
  classifyTaxi, normalizeTrcnId, findTrcnIndex, countByDevice,
  TAXI_DEVICE_ORDER, DRIVER_PRIORITY,
  type TaxiMovement, type TaxiDelivery, type TaxiStatus, type DriverGroup,
} from '@/lib/taxiTracking'
import { giveItems, CONFIRM_DEFAULT_ITEMS, type GiveItem } from '@/lib/taxiGiveItems'

// ── 날짜 유틸 (KST) ────────────────────────────────────────────────────────────
function kstToday(): string {
  return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
}
function daysAgo(n: number): string {
  return new Date(Date.now() + 9 * 3600000 - n * 86400000).toISOString().slice(0, 10)
}

async function fetchMovements(params: Record<string, string>): Promise<TaxiMovement[]> {
  const r = await fetch(`/api/taxi/movements?${new URLSearchParams(params)}`)
  const d = await r.json()
  return d.data ?? []
}

// 엑셀 → TRCN_ID 목록 (헤더 자동 감지)
function parseExcelFile(file: File): Promise<{ ids: string[]; detected: boolean }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = ev => {
      try {
        const wb = XLSX.read(new Uint8Array(ev.target!.result as ArrayBuffer), { type: 'array' })
        const ws = wb.Sheets[wb.SheetNames[0]]
        const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' })
        let headerRow = -1, col = -1
        for (let i = 0; i < Math.min(aoa.length, 20); i++) {
          const idx = findTrcnIndex(aoa[i])
          if (idx >= 0) { headerRow = i; col = idx; break }
        }
        if (col < 0) { resolve({ ids: [], detected: false }); return }
        const ids: string[] = []
        for (let k = headerRow + 1; k < aoa.length; k++) {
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

interface Perms { userId: string; center: string; isAdmin: boolean; canWrite: boolean; isGuest: boolean; canDelete: boolean }

// ── 공통: 기종 카운트 칩 ────────────────────────────────────────────────────────
function DeviceChips({ items }: { items: { device_type: string }[] }) {
  const counts = countByDevice(items)
  if (!counts.length) return null
  return (
    <div className="flex flex-wrap gap-1.5">
      {counts.map(c => (
        <span key={c.device} className="px-2 py-0.5 rounded bg-[#F1F1F0] text-[11px] text-[#2F3941]">
          {c.device} <b data-guest-blur className="text-[#D60051]">{c.count}</b>
        </span>
      ))}
    </div>
  )
}

// ── 기사 이름 표시 ───────────────────────────────────────────────────────────
// 데이터의 기사 값은 호칭(조기사·김기사 = 출고 엑셀의 담당기사 값)이라 그대로 두고, 화면에만 실제 성함(full_name)
let driverNamesP: Promise<Map<string, string>> | null = null   // 페이지 안에서 한 번만 받음
function useDriverLabel() {
  const [names, setNames] = useState<Map<string, string>>(new Map())
  useEffect(() => {
    driverNamesP ??= fetch('/api/taxi/drivers').then(r => r.json())
      .then(d => new Map<string, string>(((d.data ?? []) as { name: string; full_name: string | null }[])
        .filter(x => x.full_name).map(x => [x.name, `${x.full_name} 기사`])))
      .catch(() => new Map())
    driverNamesP.then(setNames)
  }, [])
  return useCallback((n: string | null | undefined) => (n ? names.get(n) ?? n : '-'), [names])
}

// ══════════════════════════════════════════════════════════════════════════════
// 메인
// ══════════════════════════════════════════════════════════════════════════════
// ── 탭: 월간 현황 ─────────────────────────────────────────────────────────────
function MonthlyTab() {
  const [ym, setYm] = useState(kstToday().slice(0, 7)) // 'YYYY-MM'
  const [rows, setRows] = useState<TaxiMovement[]>([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const [y, mo] = ym.split('-').map(Number)
    const lastDay = new Date(y, mo, 0).getDate()
    setRows(await fetchMovements({ from: `${ym}-01`, to: `${ym}-${String(lastDay).padStart(2, '0')}`, limit: '10000' }))
    setLoading(false)
  }, [ym])
  useEffect(() => { load() }, [load])

  const out = useMemo(() => rows.filter(r => r.direction === 'out'), [rows])
  const inn = useMemo(() => rows.filter(r => r.direction === 'in'), [rows])
  const terminated = useMemo(() => inn.filter(r => r.is_terminated).length, [inn])

  const devicePivot = useMemo(() => {
    const map = new Map<string, { out: number; in: number }>()
    for (const r of rows) {
      const d = r.device_type || '미분류'
      const e = map.get(d) ?? { out: 0, in: 0 }
      if (r.direction === 'out') e.out++; else e.in++
      map.set(d, e)
    }
    const ordered = [...TAXI_DEVICE_ORDER.filter(d => map.has(d)), ...[...map.keys()].filter(d => !TAXI_DEVICE_ORDER.includes(d))]
    return ordered.map(d => ({ device: d, ...map.get(d)! }))
  }, [rows])

  const dailyPivot = useMemo(() => {
    const map = new Map<string, { out: number; in: number }>()
    for (const r of rows) {
      const e = map.get(r.upload_date) ?? { out: 0, in: 0 }
      if (r.direction === 'out') e.out++; else e.in++
      map.set(r.upload_date, e)
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, v]) => ({ date, ...v }))
  }, [rows])

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-lg border border-[#E3E1DE] p-3 flex flex-wrap items-center gap-2">
        <input type="month" value={ym} onChange={e => setYm(e.target.value)}
          className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2" />
        <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={load}>새로고침</Button>
        <span className="text-[11px] text-[#8A949C] ml-auto">{ym} · 총 {rows.length}건</span>
      </div>

      {loading ? (
        <div className="text-[12px] text-[#8A949C] py-8 text-center">불러오는 중…</div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            <MetricCard icon={Truck} label="📤 출고 합계" value={out.length} color="#0C7A57" />
            <MetricCard icon={PackageX} label="📥 입고 합계" value={inn.length}
              sub={terminated ? `해지 ${terminated}` : undefined} color="#D60051" />
            <MetricCard icon={PackageCheck} label="순증감 (출−입)" value={out.length - inn.length} color="#2F3941" />
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <div className="bg-white rounded-lg border border-[#E3E1DE] p-4">
              <div className="text-[13px] font-bold text-[#111111] mb-2">기종별 출·입고</div>
              <div className="overflow-x-auto rounded border border-[#E3E1DE]">
                <table className="w-full text-[11px]">
                  <thead className="bg-[#F6F6F7] text-[#5A666F]"><tr>
                    <th className="px-2 py-1.5 text-left font-semibold">기종</th>
                    <th className="px-2 py-1.5 text-right font-semibold">출고</th>
                    <th className="px-2 py-1.5 text-right font-semibold">입고</th>
                  </tr></thead>
                  <tbody>
                    {devicePivot.length === 0 ? (
                      <tr><td colSpan={3} className="px-2 py-6 text-center text-[#8A949C]">데이터 없음</td></tr>
                    ) : (<>
                      {devicePivot.map(r => (
                        <tr key={r.device} className="border-t border-[#F1F1F0]">
                          <td className="px-2 py-1.5 text-[#111111]">{r.device}</td>
                          <td className="px-2 py-1.5 text-right font-mono text-[#0C7A57]">{r.out || ''}</td>
                          <td className="px-2 py-1.5 text-right font-mono text-[#D60051]">{r.in || ''}</td>
                        </tr>
                      ))}
                      <tr className="border-t border-[#E3E1DE] bg-[#F6F6F7] font-bold">
                        <td className="px-2 py-1.5">합계</td>
                        <td className="px-2 py-1.5 text-right font-mono text-[#0C7A57]">{out.length}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-[#D60051]">{inn.length}</td>
                      </tr>
                    </>)}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white rounded-lg border border-[#E3E1DE] p-4">
              <div className="text-[13px] font-bold text-[#111111] mb-2">일자별 출·입고</div>
              <div className="overflow-x-auto rounded border border-[#E3E1DE] max-h-80">
                <table className="w-full text-[11px]">
                  <thead className="sticky top-0 bg-[#F6F6F7] text-[#5A666F]"><tr>
                    <th className="px-2 py-1.5 text-left font-semibold">날짜</th>
                    <th className="px-2 py-1.5 text-right font-semibold">출고</th>
                    <th className="px-2 py-1.5 text-right font-semibold">입고</th>
                  </tr></thead>
                  <tbody>
                    {dailyPivot.length === 0 ? (
                      <tr><td colSpan={3} className="px-2 py-6 text-center text-[#8A949C]">데이터 없음</td></tr>
                    ) : dailyPivot.map(r => (
                      <tr key={r.date} className="border-t border-[#F1F1F0]">
                        <td className="px-2 py-1.5 text-[#2F3941]">{r.date}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-[#0C7A57]">{r.out || ''}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-[#D60051]">{r.in || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

export default function TaxiTerminalContent({ user }: { user: SessionUser }) {
  const center = user.assigned_center ?? user.center
  const perms: Perms = useMemo(() => {
    const isAdmin = user.role === 'admin'
    const canWrite = isAdmin || (center === '자재센터' && user.role !== 'guest')
    // 기사 앱 기록 삭제 = 관리자·자재센터 자재파트 (api: lib/taxiAuth canDeleteHandover)
    const canDelete = isAdmin || (user.role === 'materials' && center === '자재센터')
    return { userId: user.id, center, isAdmin, canWrite, isGuest: user.role === 'guest', canDelete }
  }, [user, center])

  return (
    <div className="space-y-4">
      <Tabs defaultValue="status">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="status" className="text-[12px]">현황</TabsTrigger>
          <TabsTrigger value="drivers" className="text-[12px]">기사 보유</TabsTrigger>
          <TabsTrigger value="monthly" className="text-[12px]">월간 현황</TabsTrigger>
          <TabsTrigger value="history" className="text-[12px]">이력 조회</TabsTrigger>
          <TabsTrigger value="delivery" className="text-[12px]">배송 이력</TabsTrigger>
          {!perms.isGuest && <TabsTrigger value="performance" className="text-[12px]">실적자료</TabsTrigger>}
          {!perms.isGuest && <TabsTrigger value="confirms" className="text-[12px]">납품확인서</TabsTrigger>}
          {!perms.isGuest && <TabsTrigger value="dayclose" className="text-[12px]">업무 마감</TabsTrigger>}
          {perms.canWrite && <TabsTrigger value="admin" className="text-[12px]">기사·대리점</TabsTrigger>}
        </TabsList>

        <TabsContent value="status" className="mt-4"><StatusTab perms={perms} /></TabsContent>
        <TabsContent value="drivers" className="mt-4"><DriverHoldingsTab perms={perms} /></TabsContent>
        <TabsContent value="monthly" className="mt-4"><MonthlyTab /></TabsContent>
        <TabsContent value="history" className="mt-4"><HistoryTab perms={perms} /></TabsContent>
        <TabsContent value="delivery" className="mt-4"><DeliveryTab perms={perms} /></TabsContent>
        {!perms.isGuest && <TabsContent value="performance" className="mt-4"><PerformanceTab /></TabsContent>}
        {!perms.isGuest && <TabsContent value="confirms" className="mt-4"><ConfirmTab canWrite={perms.canWrite} canDelete={perms.canDelete} /></TabsContent>}
        {!perms.isGuest && <TabsContent value="dayclose" className="mt-4"><DayCloseTable /></TabsContent>}
        {perms.canWrite && <TabsContent value="admin" className="mt-4"><TaxiAdminTab /></TabsContent>}
      </Tabs>
    </div>
  )
}

// ── 탭1: 현황 ─────────────────────────────────────────────────────────────────
function MetricCard({ icon: Icon, label, value, sub, color }: {
  icon: typeof Wrench; label: string; value: number; sub?: string; color: string
}) {
  return (
    <div className="bg-white rounded-lg border border-[#E3E1DE] p-3 flex items-center gap-3">
      <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0"
           style={{ background: color + '18' }}>
        <Icon size={18} strokeWidth={2} style={{ color }} />
      </div>
      <div className="min-w-0">
        <div className="text-[11px] text-[#5A666F] truncate">{label}</div>
        <div className="flex items-baseline gap-1">
          <span data-guest-blur className="text-[22px] font-bold leading-none font-heading" style={{ color }}>{value.toLocaleString()}</span>
          <span className="text-[11px] text-[#8A949C]">대</span>
          {sub && <span className="text-[10px] text-[#8A949C] ml-1">{sub}</span>}
        </div>
      </div>
    </div>
  )
}

// ── 표 정렬 (재사용) ─────────────────────────────────────────────────────────
type SortDir = 'asc' | 'desc'
function useSort<T extends object>(items: T[]) {
  const [sortKey, setSortKey] = useState<string | null>(null)
  const [sortDir, setSortDir] = useState<SortDir>('asc')
  const sorted = useMemo(() => {
    if (!sortKey) return items
    const k = sortKey
    return [...items].sort((a, b) => {
      const va = (a as Record<string, unknown>)[k], vb = (b as Record<string, unknown>)[k]
      let c: number
      if (typeof va === 'boolean' || typeof vb === 'boolean') c = (va ? 1 : 0) - (vb ? 1 : 0)
      else if (typeof va === 'number' && typeof vb === 'number') c = va - vb
      else c = String(va ?? '').localeCompare(String(vb ?? ''), 'ko', { numeric: true })
      return sortDir === 'asc' ? c : -c
    })
  }, [items, sortKey, sortDir])
  const toggle = (key: string) => {
    if (sortKey === key) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortKey(key); setSortDir('asc') }
  }
  return { sorted, sortKey, sortDir, toggle }
}

function SortTh({ label, field, sortKey, sortDir, onSort, className }: {
  label: string; field: string; sortKey: string | null; sortDir: SortDir; onSort: (k: string) => void; className?: string
}) {
  const active = sortKey === field
  return (
    <th className={`${className ?? 'px-2 py-1.5 text-left font-semibold'} cursor-pointer select-none hover:text-[#111111]`}
        onClick={() => onSort(field)} title="클릭하여 정렬">
      <span className="inline-flex items-center gap-0.5">{label}
        <span className="text-[8px] text-[#8A949C]">{active ? (sortDir === 'asc' ? '▲' : '▼') : '↕'}</span>
      </span>
    </th>
  )
}

function StatusTab({ perms }: { perms: Perms }) {
  const [st, setSt] = useState<TaxiStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [repairSel, setRepairSel] = useState<Set<string>>(new Set())
  const [storeSel, setStoreSel] = useState<Set<string>>(new Set())
  const [storeOpen, setStoreOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [deliverGroup, setDeliverGroup] = useState<DriverGroup | null>(null)
  const [uploadDir, setUploadDir] = useState<'in' | 'out' | null>(null)
  const [dealerOpen, setDealerOpen] = useState(false)
  const [closeOpen, setCloseOpen] = useState(false)
  const [extra, setExtra] = useState<DriverExtra>({ mats: {}, pickups: {} })

  const load = useCallback(async () => {
    setLoading(true); setMsg('')
    // 기사 카드 펼침용: 소모품 보유 + 대리점에서 받은 것 (로그인 안 한 둘러보기에선 실패 → 빈 값)
    const opt = (u: string) => fetch(u).then(r => (r.ok ? r.json() : null)).catch(() => null)
    const [d, mat, drv, hold] = await Promise.all([fetch('/api/taxi/status').then(r => r.json()), opt('/api/taxi/materials'), opt('/api/taxi/drivers'), opt('/api/taxi/holdings')])
    if (d.error) { setMsg(d.error); setSt(null) }
    else { setSt(d); setRepairSel(new Set()) }
    const nameOf = new Map<string, string>(((drv?.data ?? []) as { id: string; name: string }[]).map(x => [x.id, x.name]))
    const mats: DriverExtra['mats'] = {}
    for (const m of (mat?.holdings ?? []) as MatHolding[]) {
      const n = nameOf.get(m.driver_id)
      if (n && m.qty > 0) (mats[n] ??= []).push({ item_name: m.item_name, qty: m.qty })
    }
    setExtra({ mats, pickups: hold?.pickups ?? {} })
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  async function markRepairDone() {
    if (!repairSel.size) return
    setBusy(true); setMsg('')
    const r = await fetch('/api/taxi/repair', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [...repairSel] }),
    })
    const d = await r.json()
    setMsg(d.error ? `❌ ${d.error}` : `✅ 수리완료 ${d.updated}건 → 자재센터 보관`)
    setBusy(false)
    if (!d.error) load()
  }

  // 처음 한 번만 '불러오는 중' — 다시 불러올 땐 화면을 그대로 둬 아래 자재물류현황 표의 날짜·기사 선택이 안 풀리게
  if (loading && !st) return <div className="text-[12px] text-[#8A949C] py-8 text-center">불러오는 중…</div>
  if (!st) return <div className="text-[12px] text-[#D60051] py-8 text-center">{msg || '데이터를 불러오지 못했습니다.'}</div>

  const m = st.metrics
  // 자재센터 단말기가 없어도 대리점에서 받은 것·소모품만 가진 기사도 카드로
  const cards: DriverGroup[] = [...st.drivers, ...[...new Set([...Object.keys(extra.pickups), ...Object.keys(extra.mats)])]
    .filter(n => !st.drivers.some(g => g.driver === n)).map(n => ({ driver: n, count: 0, items: [] }))]
  // 기사 지금 보유 양품 'T600.T300' (기사 앱 마감 때와 같은 셈: 번호가 아닌 행 제외)
  const held = Object.fromEntries(st.drivers.map(g => {
    const ok = g.items.filter(i => /^\d{6,12}$/.test(i.trcn_id))
    return [g.driver, `${ok.filter(i => i.device_type.startsWith('T600')).length}.${ok.filter(i => i.device_type === 'T300').length}`]
  }))
  return (
    <div className="space-y-4">
      {/* 메트릭 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MetricCard icon={Wrench} label="🔧 수리중" value={m.repairing} color="#96620A" />
        <MetricCard icon={PackageCheck} label="📦 자재센터 보관(출고대기)" value={m.stored} color="#2F3941" />
        <MetricCard icon={Truck} label="📤 양품출고 합계" value={m.outTotal} color="#0C7A57" />
        <MetricCard icon={PackageX} label="📥 불량입고 합계" value={m.inTotal}
          sub={m.terminated ? `해지 ${m.terminated}` : undefined} color="#D60051" />
      </div>

      <div className="flex items-center gap-2">
        {perms.canWrite && (
          <>
            <Button type="button" className="h-8 text-[12px] gap-1.5 bg-[#D60051] hover:bg-[#A3003D] text-white"
                    onClick={() => setUploadDir('in')}>
              <PackageX size={14} strokeWidth={2} /> 불량입고
            </Button>
            <Button type="button" className="h-8 text-[12px] gap-1.5 bg-[#0C7A57] hover:bg-[#15803d] text-white"
                    onClick={() => setUploadDir('out')}>
              <Truck size={14} strokeWidth={2} /> 양품출고
            </Button>
            <Button type="button" className="h-8 text-[12px] gap-1.5 bg-[#2F3941] hover:bg-[#1C2126] text-white"
                    disabled={!st.drivers.length} onClick={() => setDealerOpen(true)}>
              <Send size={14} strokeWidth={2} /> 대리점 배송
            </Button>
            <Button type="button" variant="outline" className="h-8 text-[12px] gap-1.5 border-[#D60051] text-[#D60051] hover:bg-[#FDF5F8]"
                    onClick={() => setCloseOpen(true)}>
              <Mail size={14} strokeWidth={2} /> 업무마감
            </Button>
          </>
        )}
        <Button type="button" variant="outline" className="h-8 text-[12px] ml-auto" onClick={load}>새로고침</Button>
      </div>
      {msg && <div className="text-[12px] text-[#2F3941]">{msg}</div>}

      <div className="grid lg:grid-cols-2 gap-4">
        {/* 자재센터 측 */}
        <div className="space-y-4">
          {/* 수리중 */}
          <div className="bg-white rounded-lg border border-[#E3E1DE] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[13px] font-bold text-[#111111]">🔧 수리중 <span className="text-[#8A949C] font-normal">({st.repairing.length})</span></div>
              {perms.canWrite && st.repairing.length > 0 && (
                <Button type="button" className="h-7 text-[11px]" disabled={busy || !repairSel.size}
                        onClick={markRepairDone}>
                  수리완료 처리 ({repairSel.size})
                </Button>
              )}
            </div>
            <DeviceChips items={st.repairing} />
            <ItemTable items={st.repairing} selectable={perms.canWrite}
              selected={repairSel} onToggle={id => setRepairSel(prev => {
                const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n
              })}
              onToggleAll={ids => setRepairSel(prev => prev.size === ids.length ? new Set() : new Set(ids))} />
          </div>

          {/* 자재센터 보관 */}
          <div className="bg-white rounded-lg border border-[#E3E1DE] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[13px] font-bold text-[#111111]">📦 자재센터 보관 (출고 대기) <span className="text-[#8A949C] font-normal">({st.stored.length})</span></div>
              {perms.canWrite && st.stored.length > 0 && (
                <Button type="button" variant="outline" className="h-7 text-[11px] gap-1"
                        disabled={!storeSel.size} onClick={() => setStoreOpen(true)}>
                  <PackageCheck size={12} strokeWidth={2} /> 자재창고 보관 ({storeSel.size})
                </Button>
              )}
            </div>
            <DeviceChips items={st.stored} />
            <ItemTable items={st.stored} selectable={perms.canWrite}
              selected={storeSel} onToggle={id => setStoreSel(prev => {
                const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n
              })}
              onToggleAll={ids => setStoreSel(prev => prev.size === ids.length ? new Set() : new Set(ids))} />
            {perms.canWrite && st.stored.length > 0 && (
              <div className="text-[11px] text-[#8A949C]">※ 체크 후 「자재창고 보관」으로 랙·박스를 지정하면 자재창고 지도 해당 박스에 들어갑니다. 출고는 「양품출고」에서 진행하세요.</div>
            )}
          </div>
        </div>

        {/* 기사 보유 재고 */}
        <div className="bg-white rounded-lg border border-[#E3E1DE] p-4 space-y-3">
          <div className="text-[13px] font-bold text-[#111111]">🚗 물류기사 재고현황
            <span className="text-[#8A949C] font-normal"> ({st.drivers.reduce((a, g) => a + g.count, 0)})</span>
            <GuestCallout side="left" label="기사별 보유 현황 · 배송완료 처리" />
          </div>
          {cards.length === 0 ? (
            <div className="text-[11px] text-[#8A949C] py-3 text-center bg-[#F6F6F7] rounded">기사 보유 재고 없음</div>
          ) : cards.map(g => (
            <DriverCard key={g.driver} group={g} canWrite={perms.canWrite} mats={extra.mats[g.driver] ?? []} pickup={extra.pickups[g.driver]}
              onDeliver={() => setDeliverGroup(g)} />
          ))}
        </div>
      </div>

      {/* 자재 물류 현황: 업무 마감 엑셀 첫 장을 화면에 (기사 앱 기록) */}
      {!perms.isGuest && <LiveStatusSheet held={held} />}

      {uploadDir && (
        <UploadModal direction={uploadDir} onClose={() => setUploadDir(null)} onSaved={load} />
      )}

      {deliverGroup && (
        <DeliveryModal mode="driver" groups={[deliverGroup]} onClose={() => setDeliverGroup(null)}
          onDone={(m) => { setDeliverGroup(null); load().then(() => setMsg(m)) }} />
      )}

      {dealerOpen && (
        <DeliveryModal mode="dealer" groups={st.drivers} onClose={() => setDealerOpen(false)}
          onDone={(m) => { setDealerOpen(false); load().then(() => setMsg(m)) }} />
      )}

      {closeOpen && (
        <DayCloseDialog onClose={() => setCloseOpen(false)} onDone={m => { setCloseOpen(false); setMsg(m) }} />
      )}

      {storeOpen && (
        <StoreModal
          items={st.stored.filter(s => storeSel.has(s.id)).map(s => ({ trcn_id: s.trcn_id, device_type: s.device_type }))}
          onClose={() => setStoreOpen(false)}
          onDone={(m) => { setStoreOpen(false); setStoreSel(new Set()); setMsg(m) }}
        />
      )}
    </div>
  )
}

// ── 탭: 기사 보유 ─────────────────────────────────────────────────────────────
// 기사별 카드(단말기 합계·기종별·소모품·가장 오래 보유) + 전체 목록(검색·기종 필터·정렬·엑셀)
const LONG_HOLD_DAYS = 30   // 이 이상 들고 있으면 주황 표시
const ALL_DEVICES = '기종 전체'
type HoldRow = { out_id: string; driver: string; trcn_id: string; device_type: string; out_date: string; days: number }
type MatHolding = { driver_id: string; item_name: string; qty: number }

function DriverHoldingsTab({ perms }: { perms: Perms }) {
  const [st, setSt] = useState<TaxiStatus | null>(null)
  const [drivers, setDrivers] = useState<{ id: string; name: string; full_name: string | null }[]>([])
  const [matRows, setMatRows] = useState<MatHolding[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())   // 체크한 출고 기록 id
  const [dlg, setDlg] = useState<{ kind: 'fix'; rows: FixRow[] } | { kind: 'restore' } | { kind: 'mats' } | null>(null)
  const [mats, setMats] = useState<Map<string, { item_name: string; qty: number }[]>>(new Map())   // 기사 이름 → 소모품
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState('')
  const [driver, setDriver] = useState<string | null>(null)   // null = 전체
  const [device, setDevice] = useState(ALL_DEVICES)
  const [q, setQ] = useState('')
  const label = useDriverLabel()

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    const get = (u: string) => fetch(u).then(r => r.json()).catch(() => ({}))
    const [s, dr, m] = await Promise.all([get('/api/taxi/status'), get('/api/taxi/drivers'), get('/api/taxi/materials')])
    if (s.error || !s.drivers) { setMsg(s.error ?? '데이터를 불러오지 못했습니다.'); setSt(null) } else setSt(s)
    // 소모품 원장은 기사 id 기준, 단말기 출고는 기사 이름 기준 → 이름으로 맞춤 (못 받으면 소모품만 생략)
    setDrivers(dr.data ?? []); setMatRows(m.holdings ?? []); setPicked(new Set())
    const nameById = new Map<string, string>(((dr.data ?? []) as { id: string; name: string }[]).map(d => [d.id, d.name]))
    const byName = new Map<string, { item_name: string; qty: number }[]>()
    for (const h of (m.holdings ?? []) as MatHolding[]) {
      const n = nameById.get(h.driver_id); if (!n || h.qty <= 0) continue
      byName.set(n, [...(byName.get(n) ?? []), { item_name: h.item_name, qty: h.qty }])
    }
    setMats(byName)
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])
  const done = (m: string) => { setDlg(null); setMsg(m); load(true) }

  const today = kstToday()
  const rows = useMemo<HoldRow[]>(() => (st?.drivers ?? []).flatMap(g => g.items.map(i => ({
    out_id: i.out_id, driver: g.driver, trcn_id: i.trcn_id, device_type: i.device_type, out_date: i.out_date,
    days: Math.max(0, Math.round((Date.parse(today) - Date.parse(i.out_date)) / 86400000)),
  })).sort((a, b) => b.days - a.days || a.trcn_id.localeCompare(b.trcn_id))), [st, today])
  const devices = useMemo(() => TAXI_DEVICE_ORDER.filter(d => rows.some(r => r.device_type === d))
    .concat([...new Set(rows.map(r => r.device_type))].filter(d => !TAXI_DEVICE_ORDER.includes(d))), [rows])
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    return rows.filter(r => (!driver || r.driver === driver) && (device === ALL_DEVICES || r.device_type === device)
      && (!s || r.trcn_id.toLowerCase().includes(s)))
  }, [rows, driver, device, q])
  const { sorted, sortKey, sortDir, toggle } = useSort(filtered)

  function downloadExcel() {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sorted.map(r => ({
      기사: label(r.driver), TRCN_ID: r.trcn_id, 기종: r.device_type, 출고일: r.out_date, 보유일수: r.days,
    }))), '기사보유')
    XLSX.writeFile(wb, `택시기사보유_${driver ? label(driver) : '전체'}_${today}.xlsx`)
  }

  if (loading) return <div className="text-[12px] text-[#8A949C] py-8 text-center">불러오는 중…</div>
  if (!st) return <div className="text-[12px] text-[#D60051] py-8 text-center">{msg}</div>

  const total = rows.length
  return (
    <div className="space-y-4">
      {/* 기사별 카드 — 누르면 아래 목록이 그 기사만 */}
      <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {st.drivers.length === 0 && <div className="text-[12px] text-[#8A949C] py-6 text-center bg-white rounded-lg border border-[#E3E1DE]">기사 보유 재고 없음</div>}
        {st.drivers.map(g => {
          const on = driver === g.driver
          const oldest = rows.filter(r => r.driver === g.driver).reduce((a, r) => Math.max(a, r.days), 0)
          const long = rows.filter(r => r.driver === g.driver && r.days >= LONG_HOLD_DAYS).length
          const m = mats.get(g.driver) ?? []
          return (
            <button key={g.driver} type="button" onClick={() => setDriver(on ? null : g.driver)} aria-pressed={on}
              className={`text-left bg-white rounded-lg border-2 p-4 space-y-3 transition-colors ${on ? 'border-[#D60051]' : 'border-[#E3E1DE] hover:border-[#8A949C]'}`}>
              <div className="flex items-baseline justify-between gap-2">
                <span data-guest-blur className="text-[15px] font-bold text-[#111111]">{label(g.driver)}</span>
                <span className="flex items-baseline gap-1">
                  <span data-guest-blur className="text-[28px] font-bold leading-none font-heading text-[#D60051]">{g.count.toLocaleString()}</span>
                  <span className="text-[12px] text-[#8A949C]">대</span>
                </span>
              </div>
              <div className="divide-y divide-[#F1F1F0] text-[12px]">
                {countByDevice(g.items).map(c => (
                  <div key={c.device} className="flex justify-between py-1">
                    <span className="text-[#2F3941]">{c.device}</span><b data-guest-blur className="text-[#111111]">{c.count}대</b>
                  </div>
                ))}
                {m.map(x => (
                  <div key={x.item_name} className="flex justify-between py-1">
                    <span className="text-[#5A666F]">{x.item_name}</span><b data-guest-blur className="text-[#5A666F]">{x.qty}개</b>
                  </div>
                ))}
              </div>
              <div className="text-[11px] text-[#5A666F]">
                가장 오래 보유 <b data-guest-blur className={oldest >= LONG_HOLD_DAYS ? 'text-[#96620A]' : 'text-[#111111]'}>{oldest}일</b>
                {long > 0 && <span className="text-[#96620A]">, {LONG_HOLD_DAYS}일 넘은 단말기 <b data-guest-blur>{long}대</b></span>}
              </div>
            </button>
          )
        })}
      </div>

      {/* 목록 */}
      <div className="bg-white rounded-lg border border-[#E3E1DE] p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-[13px] font-bold text-[#111111] mr-auto">
            {driver ? label(driver) : '전체 기사'} 보유 단말기 <span className="text-[#8A949C] font-normal">({filtered.length}{filtered.length !== total ? ` / ${total}` : ''})</span>
            {driver && <button type="button" onClick={() => setDriver(null)} className="ml-2 text-[11px] font-normal text-[#D60051] hover:underline">전체 보기</button>}
          </div>
          <Select value={device} onValueChange={v => v !== null && setDevice(v)}>
            <SelectTrigger className="h-8 w-32 text-[12px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_DEVICES} className="text-[12px]">{ALL_DEVICES}</SelectItem>
              {devices.map(d => <SelectItem key={d} value={d} className="text-[12px]">{d}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="TRCN_ID 검색" className="h-8 w-44 text-[12px]" />
          <Button type="button" variant="outline" className="h-8 text-[12px] gap-1" disabled={!sorted.length} onClick={downloadExcel}>
            <Download size={13} strokeWidth={2} /> 엑셀
          </Button>
          <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={() => { setMsg(''); load() }}>새로고침</Button>
        </div>
        {perms.canWrite && (
          <div className="flex flex-wrap items-center gap-2 rounded-md bg-[#F6F6F7] px-3 py-2">
            <span className="text-[12px] text-[#2F3941] mr-auto">
              <b>고치는 방법</b>: 단말기 줄 끝의 <b>고치기</b>를 누르세요. 여러 대는 왼쪽 칸을 체크하면 한 번에 고칠 수 있습니다.
            </span>
            <Button type="button" variant="outline" className="h-8 text-[12px] gap-1 bg-white" onClick={() => setDlg({ kind: 'restore' })}>
              <RotateCcw size={13} strokeWidth={2} /> 목록에 없는 단말기 되돌리기
            </Button>
            <Button type="button" variant="outline" className="h-8 text-[12px] gap-1 bg-white" onClick={() => setDlg({ kind: 'mats' })}>
              <Package size={13} strokeWidth={2} /> 소모품 수량 고치기
            </Button>
          </div>
        )}
        {msg && <div role="status" className="text-[12px] font-semibold text-[#0C7A57]">{msg}</div>}
        {picked.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border-2 border-[#D60051] bg-[#FDF5F8] px-3 py-2">
            <b className="text-[12px] text-[#111111] mr-auto">{picked.size}대 선택됨</b>
            <Button type="button" className="h-8 text-[12px] gap-1 bg-[#D60051] hover:bg-[#A3003D] text-white"
              onClick={() => setDlg({ kind: 'fix', rows: rows.filter(r => picked.has(r.out_id)) })}>
              <Pencil size={13} strokeWidth={2} /> 선택한 {picked.size}대 고치기
            </Button>
            <Button type="button" variant="outline" className="h-8 text-[12px] bg-white" onClick={() => setPicked(new Set())}>선택 해제</Button>
          </div>
        )}
        <div className="overflow-x-auto rounded border border-[#E3E1DE] max-h-[60vh]">
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 bg-[#F6F6F7] text-[#5A666F]">
              <tr>
                {perms.canWrite && (
                  <th className="px-2 py-1.5 w-8">
                    <Checkbox aria-label="보이는 단말기 모두 선택" checked={sorted.length > 0 && sorted.every(r => picked.has(r.out_id))}
                      onCheckedChange={() => setPicked(p => sorted.every(r => p.has(r.out_id)) ? new Set() : new Set(sorted.map(r => r.out_id)))} />
                  </th>
                )}
                <SortTh label="기사" field="driver" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <SortTh label="TRCN_ID" field="trcn_id" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <SortTh label="기종" field="device_type" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <SortTh label="출고일" field="out_date" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <SortTh label="보유 일수" field="days" sortKey={sortKey} sortDir={sortDir} onSort={toggle}
                  className="px-2 py-1.5 text-right font-semibold" />
                {perms.canWrite && <th className="px-2 py-1.5 w-20"><span className="sr-only">고치기</span></th>}
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 ? (
                <tr><td colSpan={perms.canWrite ? 7 : 5} className="px-2 py-4 text-center text-[#8A949C]">{total ? '조건에 맞는 단말기 없음' : '기사 보유 재고 없음'}</td></tr>
              ) : sorted.map(r => (
                <tr key={r.out_id} className={`border-t border-[#F1F1F0] ${picked.has(r.out_id) ? 'bg-[#FDF5F8]' : ''}`}>
                  {perms.canWrite && (
                    <td className="px-2 py-1.5">
                      <Checkbox aria-label={`${r.trcn_id} 선택`} checked={picked.has(r.out_id)}
                        onCheckedChange={() => setPicked(p => { const n = new Set(p); if (n.has(r.out_id)) n.delete(r.out_id); else n.add(r.out_id); return n })} />
                    </td>
                  )}
                  <td data-guest-blur className="px-2 py-1.5 text-[#111111]">{label(r.driver)}</td>
                  <td data-guest-blur className="px-2 py-1.5 font-mono text-[#2F3941]">{r.trcn_id}</td>
                  <td className="px-2 py-1.5 text-[#111111]">{r.device_type}</td>
                  <td className="px-2 py-1.5 text-[#5A666F]">{r.out_date}</td>
                  <td data-guest-blur className={`px-2 py-1.5 text-right tabular-nums ${r.days >= LONG_HOLD_DAYS ? 'font-bold text-[#96620A]' : 'text-[#2F3941]'}`}>{r.days}일</td>
                  {perms.canWrite && (
                    <td className="px-2 py-1 text-right">
                      <Button type="button" variant="outline" className="h-7 px-2 text-[11px] gap-1" aria-label={`${r.trcn_id} 고치기`}
                        onClick={() => setDlg({ kind: 'fix', rows: [r] })}>
                        <Pencil size={12} strokeWidth={2} /> 고치기
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="text-[11px] text-[#8A949C]">※ 보유 일수 = 기사에게 출고된 날부터 오늘까지. {LONG_HOLD_DAYS}일 이상은 주황색. 열 제목을 누르면 정렬됩니다.</div>
      </div>

      {dlg?.kind === 'fix' && <FixDialog rows={dlg.rows} drivers={drivers} label={label} onClose={() => setDlg(null)} onDone={done} />}
      {dlg?.kind === 'restore' && <RestoreDialog label={label} onClose={() => setDlg(null)} onDone={done} />}
      {dlg?.kind === 'mats' && <MaterialsDialog drivers={drivers} mats={matRows} initialDriver={driver} label={label} onClose={() => setDlg(null)} onDone={done} />}
    </div>
  )
}

// 자재창고 보관: 선택한 보관 단말기를 랙·박스에 일괄 지정
function StoreModal({ items, onClose, onDone }: {
  items: { trcn_id: string; device_type: string }[]
  onClose: () => void
  onDone: (msg: string) => void
}) {
  const [rackNo, setRackNo] = useState('')
  const [shelf, setShelf] = useState('')
  const [boxNo, setBoxNo] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  async function submit() {
    if (!rackNo.trim() || !boxNo.trim()) { setMsg('랙 번호와 박스 번호를 입력하세요.'); return }
    setBusy(true); setMsg('')
    try {
      const res = await fetch('/api/box-terminals', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location: '자재센터', rack_no: rackNo.trim(), shelf: shelf.trim() || null, box_no: boxNo.trim(),
          items,
        }),
      })
      const d = await res.json()
      setBusy(false)
      if (!res.ok) { setMsg(`❌ ${d.error}`); return }
      onDone(`✅ ${d.stored}개 단말기를 랙 ${rackNo}${shelf ? ` · 선반 ${shelf}` : ''} · 박스 ${boxNo}에 보관했습니다.`)
    } catch { setBusy(false); setMsg('저장 실패') }
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-lg w-[440px] max-w-full my-8" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E3E1DE]">
          <div className="text-[13px] font-bold text-[#111111] flex items-center gap-1.5">
            <PackageCheck size={15} className="text-[#2F3941]" /> 자재창고 보관 — {items.length}개
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded text-[#5A666F] hover:bg-[#F1F1F0]"><X size={16} /></button>
        </div>
        <div className="p-4 space-y-3">
          <p className="text-[11px] text-[#8A949C]">선택한 단말기를 자재창고의 특정 랙·박스에 지정합니다. (자재창고 지도 해당 박스에 표시됨)</p>
          <div className="flex flex-wrap gap-2">
            <div>
              <label className="text-[11px] text-[#5A666F] block mb-0.5">랙 번호 <span className="text-[#D60051]">*</span></label>
              <input value={rackNo} onChange={e => setRackNo(e.target.value)} placeholder="예: 10-1"
                className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2 bg-white w-28" />
            </div>
            <div>
              <label className="text-[11px] text-[#5A666F] block mb-0.5">선반</label>
              <input value={shelf} onChange={e => setShelf(e.target.value)} placeholder="예: 3"
                className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2 bg-white w-20" />
            </div>
            <div>
              <label className="text-[11px] text-[#5A666F] block mb-0.5">박스 번호 <span className="text-[#D60051]">*</span></label>
              <input value={boxNo} onChange={e => setBoxNo(e.target.value)} placeholder="예: 9"
                className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2 bg-white w-24" />
            </div>
          </div>
          <div className="max-h-44 overflow-y-auto rounded border border-[#E3E1DE]">
            <table className="w-full text-[11px]">
              <thead className="sticky top-0 bg-[#F6F6F7] text-[#5A666F]"><tr>
                <th className="px-2 py-1.5 text-left font-semibold">TRCN_ID</th>
                <th className="px-2 py-1.5 text-left font-semibold">기종</th>
              </tr></thead>
              <tbody>
                {items.map(it => (
                  <tr key={it.trcn_id} className="border-t border-[#F1F1F0]">
                    <td className="px-2 py-1 font-mono text-[#2F3941]">{it.trcn_id}</td>
                    <td className="px-2 py-1 text-[#111111]">{it.device_type}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {msg && <div className="text-[11px] text-[#D60051]">{msg}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={onClose}>취소</Button>
            <Button type="button" className="h-8 text-[12px]" disabled={busy || !items.length} onClick={submit}>
              {busy ? '저장 중…' : `보관 (${items.length})`}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

// 입·출고 업로드 모달 (입고/출고 버튼 → 팝업)
function UploadModal({ direction, onClose, onSaved }: {
  direction: 'in' | 'out'; onClose: () => void; onSaved: () => void
}) {
  const isIn = direction === 'in'
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-lg w-[560px] max-w-full my-8" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E3E1DE]">
          <div className="text-[13px] font-bold text-[#111111] flex items-center gap-1.5">
            {isIn ? <><PackageX size={15} className="text-[#D60051]" /> 불량입고</> : <><Truck size={15} className="text-[#0C7A57]" /> 양품출고</>}
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded text-[#5A666F] hover:bg-[#F1F1F0]"><X size={16} /></button>
        </div>
        <div className="p-4 space-y-2">
          <p className="text-[11px] text-[#8A949C]">
            {isIn ? '현장에서 회수한 불량 단말기를 자재센터로 입고합니다. 행별로 해지 여부를 체크하세요.'
                  : '수리완료된 양품을 담당기사에게 출고합니다.'}
          </p>
          {isIn ? <InboundPanel onSaved={onSaved} /> : <OutboundPanel onSaved={onSaved} />}
        </div>
      </div>
    </div>
  )
}

// 단말기 목록 테이블 (수리중/보관 공용)
function ItemTable({ items, selectable, selected, onToggle, onToggleAll }: {
  items: { id: string; trcn_id: string; device_type: string; upload_date: string; is_terminated: boolean }[]
  selectable?: boolean
  selected?: Set<string>
  onToggle?: (id: string) => void
  onToggleAll?: (ids: string[]) => void
}) {
  const [q, setQ] = useState('')
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s ? items.filter(i =>
      i.trcn_id.toLowerCase().includes(s) || (i.device_type ?? '').toLowerCase().includes(s)) : items
  }, [items, q])
  const { sorted, sortKey, sortDir, toggle } = useSort(filtered)
  if (!items.length) return <div className="text-[11px] text-[#8A949C] py-3 text-center bg-[#F6F6F7] rounded">없음</div>
  const ids = filtered.map(i => i.id)
  const colSpan = selectable ? 5 : 4
  return (
    <div className="space-y-1.5">
      <div className="relative">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="IH·기종 검색"
          className="h-7 w-full text-[11px] border border-[#E3E1DE] rounded pl-2 pr-6 bg-white focus:outline-none focus:border-[#D60051]" />
        {q && <button type="button" onClick={() => setQ('')}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#8A949C] hover:text-[#111111] text-[11px]">✕</button>}
      </div>
      <div className="overflow-x-auto rounded border border-[#E3E1DE] max-h-72">
        <table className="w-full text-[11px]">
          <thead className="sticky top-0 bg-[#F6F6F7] text-[#5A666F]">
            <tr>
              {selectable && (
                <th className="px-2 py-1.5 w-8">
                  <input type="checkbox" checked={!!selected && ids.length > 0 && ids.every(id => selected.has(id))}
                    onChange={() => onToggleAll?.(ids)} className="cursor-pointer" />
                </th>
              )}
              <SortTh label="TRCN_ID" field="trcn_id" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
              <SortTh label="기종" field="device_type" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
              <SortTh label="입고일" field="upload_date" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
              <SortTh label="해지" field="is_terminated" sortKey={sortKey} sortDir={sortDir} onSort={toggle}
                className="px-2 py-1.5 text-center font-semibold" />
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr><td colSpan={colSpan} className="px-2 py-3 text-center text-[11px] text-[#8A949C]">검색 결과 없음</td></tr>
            ) : sorted.map(it => (
              <tr key={it.id} className="border-t border-[#F1F1F0]">
                {selectable && (
                  <td className="px-2 py-1.5 text-center">
                    <input type="checkbox" checked={!!selected?.has(it.id)}
                      onChange={() => onToggle?.(it.id)} className="cursor-pointer" />
                  </td>
                )}
                <td className="px-2 py-1.5 font-mono text-[#2F3941]">{it.trcn_id}</td>
                <td className="px-2 py-1.5 text-[#111111]">{it.device_type}</td>
                <td className="px-2 py-1.5 text-[#8A949C]">{it.upload_date}</td>
                <td className="px-2 py-1.5 text-center">
                  {it.is_terminated && <span className="text-[10px] font-bold text-white bg-[#D60051] rounded px-1.5 py-0.5">해지</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

type PickupHeld = {
  terminals: { trcn_id: string; device_type: string; reason: string; dealer: string; date: string }[]
  materials: { item: string; qty: number; dealer: string; date: string }[]
}
type DriverExtra = { mats: Record<string, { item_name: string; qty: number }[]>; pickups: Record<string, PickupHeld> }

function DriverCard({ group, canWrite, onDeliver, mats, pickup }: {
  group: DriverGroup; canWrite: boolean; onDeliver: () => void; mats: { item_name: string; qty: number }[]; pickup?: PickupHeld
}) {
  const [open, setOpen] = useState(false)
  const label = useDriverLabel()
  const pt = pickup?.terminals ?? [], pm = pickup?.materials ?? []
  const matSum = mats.reduce((a, x) => a + x.qty, 0)
  const head = 'text-[11px] font-bold text-[#2F3941]'
  const chip = 'px-2 py-0.5 rounded bg-white border border-[#E3E1DE] text-[10px] text-[#2F3941]'
  return (
    <div className="border border-[#E3E1DE] rounded-lg overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 bg-[#F6F6F7]">
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
          className="flex items-center gap-1.5 text-[12px] font-semibold text-[#111111] hover:text-[#D60051]">
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span data-guest-blur>{label(group.driver)}</span>
          <span data-guest-blur className="text-[#D60051] font-bold">{group.count}</span>
        </button>
        <span className="text-[11px] text-[#5A666F]" data-guest-blur>
          센터 {group.count}{pt.length > 0 && <> / 대리점 불량 <b className="text-[#96620A]">{pt.length}</b></>}{matSum > 0 && <> / 소모품 {matSum}</>}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <DeviceChips items={group.items} />
          {canWrite && group.count > 0 && (
            <Button type="button" variant="outline" className="h-7 text-[11px] gap-1" onClick={onDeliver}>
              <Send size={12} strokeWidth={1.9} /> 배송완료
            </Button>
          )}
        </div>
      </div>
      {open && (
        <div className="px-3 py-2 space-y-3" data-guest-blur>
          <div className="space-y-1.5">
            <div className={head}>자재센터에서 받은 것 <span className="font-normal text-[#8A949C]">(양품 단말기 {group.count}대{matSum > 0 ? `, 소모품 ${matSum}개` : ''})</span></div>
            {group.items.length > 0 && <div className="flex flex-wrap gap-1.5">
              {group.items.map(it => (
                <span key={it.out_id} className={chip}>
                  <span className="font-mono">{it.trcn_id}</span>
                  <span className="text-[#8A949C] ml-1">{it.device_type}</span>
                </span>
              ))}
            </div>}
            {mats.length > 0 && <div className="flex flex-wrap gap-1.5">
              {mats.map(x => <span key={x.item_name} className={chip}>{x.item_name} <b className="text-[#D60051]">{x.qty}</b></span>)}
            </div>}
            {!group.items.length && !mats.length && <div className="text-[11px] text-[#8A949C]">없음</div>}
          </div>
          <div className="space-y-1.5">
            <div className={head}>대리점에서 받은 것 <span className="font-normal text-[#8A949C]">(기사 앱 회수, 아직 자재센터 불량입고 전 — 단말기 {pt.length}대)</span></div>
            {pt.length > 0 ? (
              <table className="w-full text-[11px]">
                <thead><tr className="text-left text-[#8A949C]"><th className="font-normal py-0.5">단말기</th><th className="font-normal">기종</th><th className="font-normal">대리점</th><th className="font-normal">회수일</th><th className="font-normal">사유</th></tr></thead>
                <tbody>{pt.map(t => (
                  <tr key={t.trcn_id + t.date} className="border-t border-[#F1F1F0]">
                    <td className="py-0.5 font-mono">{t.trcn_id}</td><td>{t.device_type}</td><td>{t.dealer}</td><td>{t.date.slice(5)}</td><td>{t.reason}</td>
                  </tr>
                ))}</tbody>
              </table>
            ) : <div className="text-[11px] text-[#8A949C]">없음</div>}
            {pm.length > 0 && <div className="flex flex-wrap gap-1.5">
              {pm.map((x, i) => <span key={i} className={chip}>{x.item} <b className="text-[#96620A]">{x.qty}</b> <span className="text-[#8A949C]">{x.dealer} {x.date.slice(5)}</span></span>)}
            </div>}
          </div>
        </div>
      )}
    </div>
  )
}

// 배송완료 모달 — 목록에서 체크 또는 번호 입력(엑셀/직접)으로 선택 후 대리점에 배송 처리
//   mode 'driver': 기사 1명 보유분, 전체 기본 선택, 대리점 선택사항
//   mode 'dealer': 전체 기사 보유분, 특정 대리점 필수 (기사 자동 매칭)
type HeldItem = { trcn_id: string; device_type: string; driver: string; out_id: string }
function DeliveryModal({ mode, groups, onClose, onDone }: {
  mode: 'driver' | 'dealer'; groups: DriverGroup[]; onClose: () => void; onDone: (msg: string) => void
}) {
  const dealerMode = mode === 'dealer'
  const label = useDriverLabel()
  const held = useMemo<HeldItem[]>(() => groups.flatMap(g => g.items.map(i => ({ ...i, driver: g.driver }))), [groups])
  const byId = useMemo(() => new Map(held.map(h => [h.trcn_id, h])), [held])
  const [sel, setSel] = useState<Set<string>>(() => new Set(dealerMode ? [] : held.map(h => h.trcn_id)))
  const [date, setDate] = useState(kstToday())
  const [dealer, setDealer] = useState('')
  const [notes, setNotes] = useState('')
  const [manual, setManual] = useState('')
  const [fileName, setFileName] = useState('')
  const [unmatched, setUnmatched] = useState<string[]>([])
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase()
    return t ? held.filter(i =>
      i.trcn_id.toLowerCase().includes(t) || (i.device_type ?? '').toLowerCase().includes(t) || i.driver.toLowerCase().includes(t)) : held
  }, [held, q])
  const { sorted, sortKey, sortDir, toggle } = useSort(filtered)
  const visIds = filtered.map(i => i.trcn_id)
  const allVisSel = visIds.length > 0 && visIds.every(id => sel.has(id))

  // 입력된 번호 → 기사 보유분만 체크, 나머지는 미매칭으로 표시
  function applyIds(ids: string[]) {
    const ok: string[] = [], bad: string[] = []
    for (const id of new Set(ids)) (byId.has(id) ? ok : bad).push(id)
    setSel(prev => new Set([...prev, ...ok]))
    setUnmatched(bad)
    setMsg(ok.length ? `${ok.length}건 선택됨${bad.length ? ` · 기사 보유 아님 ${bad.length}건` : ''}` : '기사 보유 중인 단말기가 없습니다.')
  }
  function applyManual() { applyIds(manual.split(/[\n,\s]+/).map(normalizeTrcnId).filter(Boolean)); setFileName('') }
  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; if (!f) return
    e.target.value = '' // 같은 파일 재선택 시에도 onChange 발생
    setFileName(f.name)
    try {
      const { ids, detected } = await parseExcelFile(f)
      if (!detected) { setMsg('단말기ID 컬럼을 찾지 못했습니다.'); return }
      applyIds(ids)
    } catch { setMsg('파일 읽기 실패') }
  }

  async function submit() {
    if (dealerMode && !dealer.trim()) { setMsg('대리점을 입력하세요.'); return }
    const rows = held.filter(i => sel.has(i.trcn_id))
      .map(i => ({ trcn_id: i.trcn_id, device_type: i.device_type, driver_name: i.driver }))
    if (!rows.length) { setMsg('선택된 단말기가 없습니다.'); return }
    setBusy(true); setMsg('')
    try {
      const r = await fetch('/api/taxi/deliveries', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delivery_date: date, dealer_name: dealer, notes, rows }),
      })
      const d = await r.json()
      if (d.error) { setMsg(`❌ ${d.error}`); return }
      onDone(`✅ ${dealer.trim() || groups[0]?.driver || ''} 배송완료 ${d.inserted}건`)
    } catch { setMsg('❌ 전송 실패') }
    finally { setBusy(false) }
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-lg w-[600px] max-w-full my-8" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E3E1DE]">
          <div className="text-[13px] font-bold text-[#111111] flex items-center gap-1.5">
            <Send size={15} className="text-[#2F3941]" /> {dealerMode ? '대리점 배송 — 기사 보유분 일괄 처리' : `배송완료 처리 — ${groups[0]?.driver ?? ''}`}
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded text-[#5A666F] hover:bg-[#F1F1F0]"><X size={16} /></button>
        </div>
        <div className="p-4 space-y-3">
          <p className="text-[11px] text-[#8A949C]">
            {dealerMode ? '기사가 보유 중인 단말기를 특정 대리점으로 배송완료 처리합니다. ' : ''}목록에서 체크하거나, 번호를 엑셀/직접 입력하면 자동으로 선택됩니다.
          </p>
          <div className="flex flex-wrap gap-2 items-end">
            <div>
              <label className="text-[11px] text-[#5A666F] block mb-0.5">배송 날짜</label>
              <input type="date" value={date} onChange={e => setDate(e.target.value)}
                className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2" />
            </div>
            <div className="flex-1 min-w-[160px]">
              <label className="text-[11px] text-[#5A666F] block mb-0.5">대리점/인계처 {dealerMode ? <span className="text-[#D60051]">*</span> : '(선택)'}</label>
              <Input value={dealer} onChange={e => setDealer(e.target.value)} className="h-8 text-[12px]" placeholder="예: ○○대리점" />
            </div>
          </div>
          <div className="flex flex-wrap gap-2 items-end">
            <input ref={fileRef} type="file" accept=".xlsx,.xls" onChange={handleFile} className="hidden" />
            <Button type="button" variant="outline" className="h-8 text-[12px] gap-1.5" onClick={() => fileRef.current?.click()}>
              <Upload size={14} /> 엑셀
            </Button>
            <span className="text-[11px] text-[#5A666F] truncate max-w-[140px] self-center">{fileName || '파일 없음'}</span>
          </div>
          <div className="flex gap-2">
            <textarea value={manual} onChange={e => setManual(e.target.value)} rows={2}
              className="flex-1 text-[12px] border border-[#E3E1DE] rounded px-2 py-1 bg-white" placeholder="직접 입력 (줄바꿈/쉼표): 182100001, ..." />
            <Button type="button" variant="outline" className="h-8 text-[12px] self-end" onClick={applyManual}>선택</Button>
          </div>
          {unmatched.length > 0 && (
            <div className="text-[11px] text-[#D60051] bg-[#FCEEF3] rounded px-2 py-1.5 max-h-20 overflow-y-auto">
              기사 보유 아님 ({unmatched.length}): <span className="font-mono">{unmatched.join(', ')}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] text-[#5A666F]">
              선택 ({sel.size}/{held.length})
              {q.trim() && <span className="text-[#D60051] ml-1">· 검색 {filtered.length}건</span>}
              {sel.size > 0 && <button type="button" className="ml-2 underline text-[#8A949C]" onClick={() => { setSel(new Set()); setUnmatched([]) }}>선택 해제</button>}
            </div>
            <div className="relative">
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="IH·기종·기사 검색"
                className="h-7 w-44 text-[11px] border border-[#E3E1DE] rounded pl-2 pr-6 bg-white focus:outline-none focus:border-[#D60051]" />
              {q && <button type="button" onClick={() => setQ('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#8A949C] hover:text-[#111111] text-[11px]">✕</button>}
            </div>
          </div>
          <div className="max-h-60 overflow-y-auto rounded border border-[#E3E1DE]">
            <table className="w-full text-[11px]">
              <thead className="sticky top-0 bg-[#F6F6F7] text-[#5A666F]"><tr>
                <th className="px-2 py-1.5 w-8">
                  <input type="checkbox" checked={allVisSel}
                    onChange={() => setSel(prev => {
                      const n = new Set(prev)
                      if (allVisSel) visIds.forEach(id => n.delete(id))
                      else visIds.forEach(id => n.add(id))
                      return n
                    })}
                    className="cursor-pointer" />
                </th>
                <SortTh label="TRCN_ID" field="trcn_id" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <SortTh label="기종" field="device_type" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                {dealerMode && <SortTh label="기사" field="driver" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />}
              </tr></thead>
              <tbody>
                {sorted.length === 0 ? (
                  <tr><td colSpan={4} className="px-2 py-3 text-center text-[11px] text-[#8A949C]">검색 결과 없음</td></tr>
                ) : sorted.map(it => (
                  <tr key={it.out_id} className={`border-t border-[#F1F1F0] ${sel.has(it.trcn_id) ? 'bg-[#F6F6F7]' : ''}`}>
                    <td className="px-2 py-1.5 text-center">
                      <input type="checkbox" checked={sel.has(it.trcn_id)}
                        onChange={() => setSel(prev => { const n = new Set(prev); if (n.has(it.trcn_id)) n.delete(it.trcn_id); else n.add(it.trcn_id); return n })}
                        className="cursor-pointer" />
                    </td>
                    <td className="px-2 py-1.5 font-mono text-[#2F3941]">{it.trcn_id}</td>
                    <td className="px-2 py-1.5 text-[#111111]">{it.device_type}</td>
                    {dealerMode && <td className="px-2 py-1.5 text-[#111111]">{label(it.driver)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Input value={notes} onChange={e => setNotes(e.target.value)} className="h-8 text-[12px]" placeholder="비고 (선택)" />
          {msg && <div className="text-[11px] text-[#2F3941]">{msg}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={onClose}>취소</Button>
            <Button type="button" className="h-8 text-[12px] bg-[#2F3941] hover:bg-[#1C2126] text-white" disabled={busy || !sel.size || (dealerMode && !dealer.trim())} onClick={submit}>
              {busy ? '처리 중…' : `배송완료 (${sel.size})`}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

// 불량입고 패널 (행별 해지)
function InboundPanel({ onSaved }: { onSaved: () => void }) {
  const [date, setDate] = useState(kstToday())
  const [rows, setRows] = useState<{ id: string; terminated: boolean }[]>([])
  const [fileName, setFileName] = useState('')
  const [manual, setManual] = useState('')
  const [notes, setNotes] = useState('')
  const [force, setForce] = useState(false)
  const [dups, setDups] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const classified = useMemo(() => rows.map(r => ({ ...r, device: classifyTaxi(r.id) })), [rows])
  const invalid = classified.filter(c => c.device === '미분류').length
  const { sorted: sortedRows, sortKey, sortDir, toggle } = useSort(classified)

  function setIds(ids: string[]) {
    setRows(ids.map(id => ({ id, terminated: false })))
    setMsg(''); setDups(null); setForce(false)
  }
  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; if (!f) return
    setFileName(f.name)
    try {
      const { ids, detected } = await parseExcelFile(f)
      if (!detected) { setMsg('단말기ID 컬럼을 찾지 못했습니다.'); setRows([]); return }
      setIds(ids)
    } catch { setMsg('파일 읽기 실패'); setRows([]) }
  }
  function applyManual() {
    setIds(manual.split(/[\n,\s]+/).map(normalizeTrcnId).filter(Boolean)); setFileName('')
  }

  async function save() {
    if (!rows.length) { setMsg('단말기ID가 없습니다.'); return }
    setBusy(true); setMsg('')
    try {
      const ids = rows.map(r => r.id)
      if (dups === null) {
        const r = await fetch('/api/taxi/movements/check', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ direction: 'in', upload_date: date, trcn_ids: ids }),
        })
        const dl: string[] = (await r.json()).dups ?? []
        setDups(dl)
        if (dl.length && !force) {
          setMsg(`중복 ${dl.length}건. "중복 무시" 체크 후 다시 저장하세요.`); setBusy(false); return
        }
      }
      const r = await fetch('/api/taxi/movements', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          direction: 'in', upload_date: date, file_name: fileName || null, notes: notes || null,
          items: rows.map(x => ({ trcn_id: x.id, is_terminated: x.terminated })), force,
        }),
      })
      const d = await r.json()
      if (d.error) { setMsg(d.error); setBusy(false); return }
      let mm = `저장 완료: ${d.inserted}건`
      if (d.unclassified) mm += ` · 미분류 ${d.unclassified}건`
      if (d.dups) mm += ` · 중복 ${d.dups}건`
      if (d.removedFromBox) mm += ` · 박스에서 ${d.removedFromBox}개 제거`
      setMsg(mm)
      setRows([]); setFileName(''); setManual(''); setNotes(''); setDups(null); setForce(false)
      if (fileRef.current) fileRef.current.value = ''
      onSaved()
    } catch { setMsg('저장 실패') }
    setBusy(false)
  }

  const termCount = rows.filter(r => r.terminated).length
  return (
    <div className="space-y-3 p-3 bg-[#F6F6F7] rounded-lg border border-[#E3E1DE]">
      <div className="flex flex-wrap gap-2 items-end">
        <div>
          <label className="text-[11px] text-[#5A666F] block mb-0.5">입고 날짜</label>
          <input type="date" value={date} onChange={e => setDate(e.target.value)}
            className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2 bg-white" />
        </div>
        <input ref={fileRef} type="file" accept=".xlsx,.xls" onChange={handleFile} className="hidden" />
        <Button type="button" variant="outline" className="h-8 text-[12px] gap-1.5" onClick={() => fileRef.current?.click()}>
          <Upload size={14} /> 엑셀
        </Button>
        <span className="text-[11px] text-[#5A666F] truncate max-w-[140px] self-center">{fileName || '파일 없음'}</span>
      </div>
      <div className="flex gap-2">
        <textarea value={manual} onChange={e => setManual(e.target.value)} rows={2}
          className="flex-1 text-[12px] border border-[#E3E1DE] rounded px-2 py-1 bg-white" placeholder="직접 입력 (줄바꿈/쉼표): 182100001, ..." />
        <Button type="button" variant="outline" className="h-8 text-[12px] self-end" onClick={applyManual}>적용</Button>
      </div>

      {rows.length > 0 && (
        <>
          <div className="text-[11px] flex flex-wrap gap-3">
            <span className="text-[#0C7A57]">유효 <b>{rows.length - invalid}</b></span>
            {invalid > 0 && <span className="text-[#D60051]">미분류 <b>{invalid}</b></span>}
            <span className="text-[#8A949C]">전체 {rows.length}</span>
            <span className="text-[#D60051] ml-auto">해지 {termCount}</span>
          </div>
          <div className="max-h-52 overflow-y-auto rounded border border-[#E3E1DE]">
            <table className="w-full text-[11px]">
              <thead className="sticky top-0 bg-[#F6F6F7] text-[#5A666F]"><tr>
                <SortTh label="TRCN_ID" field="id" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <SortTh label="기종" field="device" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <SortTh label="해지" field="terminated" sortKey={sortKey} sortDir={sortDir} onSort={toggle}
                  className="px-2 py-1.5 text-center font-semibold" />
              </tr></thead>
              <tbody>
                {sortedRows.map((c, i) => (
                  <tr key={`${c.id}-${i}`} className="border-t border-[#F1F1F0]">
                    <td className="px-2 py-1 font-mono text-[#2F3941]">{c.id}</td>
                    <td className={`px-2 py-1 ${c.device === '미분류' ? 'text-[#D60051]' : 'text-[#111111]'}`}>{c.device}</td>
                    <td className="px-2 py-1 text-center">
                      <input type="checkbox" checked={c.terminated} className="cursor-pointer"
                        onChange={() => setRows(prev => prev.map(r => r.id === c.id ? { ...r, terminated: !r.terminated } : r))} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Input value={notes} onChange={e => setNotes(e.target.value)} className="h-8 text-[12px] bg-white" placeholder="비고 (선택)" />

      {dups !== null && dups.length > 0 && (
        <div className="flex items-center gap-2 text-[11px]">
          <Checkbox checked={force} onCheckedChange={v => setForce(!!v)} id="force-in" />
          <label htmlFor="force-in" className="text-[#D60051]">중복 {dups.length}건 무시하고 강제 저장</label>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Button type="button" className="h-8 text-[12px]" disabled={busy || !rows.length} onClick={save}>{busy ? '저장 중…' : '입고 저장'}</Button>
        {msg && <span className="text-[11px] text-[#2F3941]">{msg}</span>}
      </div>
    </div>
  )
}

// 담당기사 선택지 = 기사 관리(taxi_drivers)의 활성 기사 + '추가출고'. API 실패 시 기존 고정 목록
function useDriverOptions(): string[] {
  const [opts, setOpts] = useState<string[]>([...DRIVER_PRIORITY])
  useEffect(() => {
    fetch('/api/taxi/drivers').then(r => r.json()).then(d => {
      const names = (d.data ?? []).filter((x: { is_active: boolean }) => x.is_active).map((x: { name: string }) => x.name)
      if (names.length) setOpts([...names, '추가출고'])
    }).catch(() => {})
  }, [])
  return opts
}

// 양품출고 소모품 한 품목 → 창고에서 뺄 자재센터 자재(박스) 고르기. 0 = 창고에 없는 품목(차감 안 함)
interface GiveBox { id: number; item_name: string; quantity: number | null; rack_no: string | null; shelf: string | null; box_no: string | null }
const boxLabel = (b: GiveBox) => `${b.item_name}${[b.rack_no, b.shelf, b.box_no].some(Boolean) ? ` (${[b.rack_no, b.shelf, b.box_no].filter(Boolean).join('-')})` : ''} · 재고 ${b.quantity ?? 0}`
function GiveBoxPicker({ item, qty, pick, onPick }: { item: string; qty: number; pick: GiveBox | 0 | undefined; onPick: (p: GiveBox | 0) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<GiveBox[] | null>(null)
  async function search() {
    if (!q.trim()) return
    const d = await fetch(`/api/warehouse?${new URLSearchParams({ center: '자재센터', q: q.trim() })}`).then(r => r.json()).catch(() => ({}))
    setRows(d.data ?? [])
  }
  const short = pick && (pick.quantity ?? 0) < qty
  return (
    <div className="text-[12px]">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold">{item} {qty}개</span>
        <span className="text-[#8A949C]">←</span>
        {pick === undefined ? <span className="text-[#D60051]">자재 미선택</span>
          : pick === 0 ? <span className="text-[#5A666F]">창고에 없음 (차감 안 함)</span>
          : <span className={short ? 'text-[#D60051]' : 'text-[#2F3941]'}>{boxLabel(pick)}{short && ' — 재고 부족'}</span>}
        <button type="button" className="text-[11px] text-[#0C7A57] underline" onClick={() => { setOpen(!open); if (!q) setQ(item) }}>{open ? '닫기' : pick === undefined ? '고르기' : '바꾸기'}</button>
      </div>
      {open && (
        <div className="mt-1 ml-2 space-y-1">
          <div className="flex gap-1.5">
            <Input className="h-7 text-[12px] w-48" placeholder="자재 검색 (자재센터)" value={q} onChange={e => setQ(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); search() } }} />
            <Button type="button" variant="outline" className="h-7 text-[11px]" onClick={search}>검색</Button>
            <Button type="button" variant="outline" className="h-7 text-[11px]" onClick={() => { onPick(0); setOpen(false) }}>창고에 없음</Button>
          </div>
          {rows && (rows.length ? (
            <div className="max-h-40 overflow-y-auto rounded border border-[#E3E1DE]">
              {rows.map(r => (
                <button type="button" key={r.id} onClick={() => { onPick(r); setOpen(false) }}
                  className="block w-full border-b border-[#F1F1F0] px-2 py-1 text-left hover:bg-[#F6F6F7]">{boxLabel(r)}</button>
              ))}
            </div>
          ) : <div className="text-[11px] text-[#8A949C]">검색 결과 없음</div>)}
        </div>
      )}
    </div>
  )
}

// 양품출고 패널 (담당기사 일괄)
function OutboundPanel({ onSaved }: { onSaved: () => void }) {
  const DRIVER_OPTIONS = useDriverOptions()
  const label = useDriverLabel()
  const [date, setDate] = useState(kstToday())
  const [driver, setDriver] = useState('')
  const [ids, setIds] = useState<string[]>([])
  const [fileName, setFileName] = useState('')
  const [manual, setManual] = useState('')
  const [notes, setNotes] = useState('')
  const [force, setForce] = useState(false)
  const [dups, setDups] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  // 같이 줄 소모품 = 기사 앱 전달 화면 품목 (납품확인서 줄은 자재사이트에서 고친 목록)
  const [giveList, setGiveList] = useState<GiveItem[]>(() => giveItems(CONFIRM_DEFAULT_ITEMS))
  const [give, setGive] = useState<Record<string, string>>({})
  // 품목 → 창고에서 뺄 자재센터 자재(박스). 0 = 창고에 없는 품목(차감 안 함). 서버가 마지막 선택을 기억
  const [picks, setPicks] = useState<Record<string, GiveBox | 0>>({})
  useEffect(() => {
    fetch('/api/taxi/confirm-items').then(r => r.json()).then(d => { if (Array.isArray(d.items)) setGiveList(giveItems(d.items)) }).catch(() => {})
    fetch('/api/taxi/materials?picks=1').then(r => r.json()).then(d => { if (d.picks) setPicks(d.picks) }).catch(() => {})
  }, [])
  const canGive = !!driver && driver !== '추가출고'
  const gives = canGive ? giveList.filter(i => Number(give[i.name]) > 0).map(i => {
    const p = picks[i.name]
    return { item_name: i.name, qty: Number(give[i.name]), warehouse_id: p === 0 ? 0 : p?.id }
  }) : []
  const unpicked = gives.filter(g => g.warehouse_id === undefined).map(g => g.item_name)

  const classified = useMemo(() => ids.map(id => ({ id, device: classifyTaxi(id) })), [ids])
  const invalid = classified.filter(c => c.device === '미분류').length

  function reset(newIds: string[]) { setIds(newIds); setMsg(''); setDups(null); setForce(false) }
  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; if (!f) return
    setFileName(f.name)
    try {
      const { ids: parsed, detected } = await parseExcelFile(f)
      if (!detected) { setMsg('단말기ID 컬럼을 찾지 못했습니다.'); setIds([]); return }
      reset(parsed)
    } catch { setMsg('파일 읽기 실패'); setIds([]) }
  }
  function applyManual() { reset(manual.split(/[\n,\s]+/).map(normalizeTrcnId).filter(Boolean)); setFileName('') }

  // 소모품만 (단말기 출고 뒤 소모품 저장이 실패했을 때 다시 저장)
  async function saveGive(): Promise<string> {
    const r = await fetch('/api/taxi/materials', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'give', driver_name: driver, items: gives, memo: `양품출고 ${date}` }),
    })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(d.error ?? '소모품 저장 실패')
    setGive({})
    // 창고 재고가 줄었으니 고른 자재의 재고 표시 새로
    fetch('/api/taxi/materials?picks=1').then(r => r.json()).then(d => { if (d.picks) setPicks(d.picks) }).catch(() => {})
    return `소모품 ${d.count}개 전달${d.deducted ? ` (창고 ${d.deducted}개 차감)` : ''}`
  }

  async function save() {
    if (!driver.trim()) { setMsg('담당기사를 입력하세요.'); return }
    if (unpicked.length) { setMsg(`창고에서 뺄 자재를 고르세요: ${unpicked.join(', ')}`); return }
    if (!ids.length) {
      if (!gives.length) { setMsg('단말기ID가 없습니다.'); return }
      setBusy(true); setMsg('')
      try { setMsg(`${await saveGive()} (${label(driver)})`); onSaved() } catch (e) { setMsg((e as Error).message) }
      setBusy(false); return
    }
    setBusy(true); setMsg('')
    try {
      if (dups === null) {
        const r = await fetch('/api/taxi/movements/check', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ direction: 'out', upload_date: date, trcn_ids: ids }),
        })
        const dl: string[] = (await r.json()).dups ?? []
        setDups(dl)
        if (dl.length && !force) { setMsg(`중복 ${dl.length}건. "중복 무시" 체크 후 다시 저장하세요.`); setBusy(false); return }
      }
      const r = await fetch('/api/taxi/movements', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ direction: 'out', upload_date: date, driver_name: driver,
          file_name: fileName || null, notes: notes || null, trcn_ids: ids, force }),
      })
      const d = await r.json()
      if (d.error) { setMsg(d.error); setBusy(false); return }
      let mm = `출고 완료: ${d.inserted}건 (${label(driver)})`
      if (d.unclassified) mm += ` · 미분류 ${d.unclassified}건`
      if (d.dups) mm += ` · 중복 ${d.dups}건`
      if (d.removedFromBox) mm += ` · 박스에서 ${d.removedFromBox}개 제거`
      if (gives.length) {
        try { mm += ` · ${await saveGive()}` }
        catch (e) { mm += ` · 소모품은 저장 못 함(${(e as Error).message}) — 수량 그대로 두었으니 다시 「소모품만 저장」` }
      }
      setMsg(mm)
      setIds([]); setFileName(''); setManual(''); setNotes(''); setDups(null); setForce(false)
      if (fileRef.current) fileRef.current.value = ''
      onSaved()
    } catch { setMsg('저장 실패') }
    setBusy(false)
  }

  return (
    <div className="space-y-3 p-3 bg-[#F6F6F7] rounded-lg border border-[#E3E1DE]">
      <div className="flex flex-wrap gap-2 items-end">
        <div>
          <label className="text-[11px] text-[#5A666F] block mb-0.5">출고 날짜</label>
          <input type="date" value={date} onChange={e => setDate(e.target.value)}
            className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2 bg-white" />
        </div>
        <div>
          <label className="text-[11px] text-[#5A666F] block mb-0.5">담당기사 <span className="text-[#D60051]">*</span></label>
          <Select value={driver} onValueChange={v => v !== null && setDriver(v)}>
            <SelectTrigger className="h-8 text-[12px] w-32 bg-white"><SelectValue>{(v: string) => (v ? label(v) : '기사 선택')}</SelectValue></SelectTrigger>
            <SelectContent>{DRIVER_OPTIONS.map(d => <SelectItem key={d} value={d} className="text-[12px]">{label(d)}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 items-end">
        <input ref={fileRef} type="file" accept=".xlsx,.xls" onChange={handleFile} className="hidden" />
        <Button type="button" variant="outline" className="h-8 text-[12px] gap-1.5" onClick={() => fileRef.current?.click()}>
          <Upload size={14} /> 엑셀
        </Button>
        <span className="text-[11px] text-[#5A666F] truncate max-w-[140px] self-center">{fileName || '파일 없음'}</span>
      </div>
      <div className="flex gap-2">
        <textarea value={manual} onChange={e => setManual(e.target.value)} rows={2}
          className="flex-1 text-[12px] border border-[#E3E1DE] rounded px-2 py-1 bg-white" placeholder="직접 입력 (줄바꿈/쉼표): 182100001, ..." />
        <Button type="button" variant="outline" className="h-8 text-[12px] self-end" onClick={applyManual}>적용</Button>
      </div>

      {ids.length > 0 && (
        <div className="text-[11px] flex flex-wrap gap-3">
          <span className="text-[#0C7A57]">유효 <b>{ids.length - invalid}</b></span>
          {invalid > 0 && <span className="text-[#D60051]">미분류 <b>{invalid}</b></span>}
          <span className="text-[#8A949C]">전체 {ids.length}</span>
        </div>
      )}

      <Input value={notes} onChange={e => setNotes(e.target.value)} className="h-8 text-[12px] bg-white" placeholder="비고 (선택)" />

      {canGive && (
        <details className="rounded border border-[#E3E1DE] bg-white px-2 py-1.5 text-[12px]">
          <summary className="cursor-pointer font-semibold text-[#2F3941]">
            소모품도 같이 주기{gives.length > 0 && <span className="text-[#0C7A57]"> · {gives.reduce((s, g) => s + g.qty, 0)}개</span>}
          </summary>
          <p className="mt-1 text-[11px] text-[#8A949C]">기사 앱 전달 화면의 품목 그대로입니다. 준 수량은 기사 보유 소모품에 더해지고, 기사가 대리점에 전달하면 빠집니다. 창고 재고는 품목마다 고른 자재센터 자재에서 차감됩니다(한 번 고르면 기억).</p>
          {[...new Set(giveList.map(i => i.group))].map(g => (
            <div key={g} className="mt-1.5">
              <div className="text-[11px] font-semibold text-[#5A666F]">{g}</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1">
                {giveList.filter(i => i.group === g).map(i => (
                  <label key={i.name} className="flex items-center justify-between gap-1">
                    <span className="truncate">{i.name}</span>
                    <input inputMode="numeric" aria-label={`${i.name} 수량`} value={give[i.name] ?? ''} placeholder="0"
                      onChange={e => setGive(v => ({ ...v, [i.name]: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
                      className="h-7 w-12 shrink-0 rounded border border-[#E3E1DE] px-1 text-right tabular-nums" />
                  </label>
                ))}
              </div>
            </div>
          ))}
          {gives.length > 0 && (
            <div className="mt-2 border-t border-[#F1F1F0] pt-1.5 space-y-1">
              <div className="text-[11px] font-semibold text-[#5A666F]">창고에서 뺄 자재 (자재센터)</div>
              {gives.map(g => (
                <GiveBoxPicker key={g.item_name} item={g.item_name} qty={g.qty} pick={picks[g.item_name]}
                  onPick={p => setPicks(v => ({ ...v, [g.item_name]: p }))} />
              ))}
            </div>
          )}
        </details>
      )}

      {dups !== null && dups.length > 0 && (
        <div className="flex items-center gap-2 text-[11px]">
          <Checkbox checked={force} onCheckedChange={v => setForce(!!v)} id="force-out" />
          <label htmlFor="force-out" className="text-[#D60051]">중복 {dups.length}건 무시하고 강제 저장</label>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Button type="button" className="h-8 text-[12px]" disabled={busy || (!ids.length && !gives.length) || !driver} onClick={save}>{busy ? '저장 중…' : !ids.length && gives.length ? '소모품만 저장' : '출고 저장'}</Button>
        {msg && <span className="text-[11px] text-[#2F3941]">{msg}</span>}
      </div>
    </div>
  )
}

// ── 탭3: 이력 조회 (+ 수정/삭제) ──────────────────────────────────────────────
function exportMovements(rows: TaxiMovement[], from: string, to: string) {
  const data = rows.map(r => ({
    이동날짜: r.upload_date, 방향: r.direction === 'out' ? '출고' : '입고',
    기종: r.device_type, TRCN_ID: r.trcn_id, 담당기사: r.driver_name ?? '',
    해지: r.is_terminated ? 'Y' : '', 수리완료: r.is_repair_done ? 'Y' : '', 파일명: r.file_name ?? '',
  }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), '이력')
  XLSX.writeFile(wb, `택시단말기이력_${from}_${to}.xlsx`)
}

function HistoryTab({ perms }: { perms: Perms }) {
  const label = useDriverLabel()
  const [from, setFrom] = useState(daysAgo(30))
  const [to, setTo] = useState(kstToday())
  const [dir, setDir] = useState('전체')
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState<TaxiMovement[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState<TaxiMovement | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const params: Record<string, string> = { from, to, limit: '5000' }
    if (dir === '출고') params.direction = 'out'
    if (dir === '입고') params.direction = 'in'
    setRows(await fetchMovements(params)); setLoading(false)
  }, [from, to, dir])
  useEffect(() => { load() }, [load])

  const filtered = useMemo(() => {
    if (!search.trim()) return rows
    const q = search.toLowerCase()
    return rows.filter(r => [r.trcn_id, r.device_type, r.driver_name ?? '', r.file_name ?? ''].some(v => String(v).toLowerCase().includes(q)))
  }, [rows, search])
  const { sorted, sortKey, sortDir, toggle } = useSort(filtered)

  async function delOne(id: string) {
    if (!confirm('이 레코드를 삭제할까요?')) return
    setBusy(true)
    await fetch('/api/taxi/movements', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
    })
    setBusy(false); load()
  }

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-lg border border-[#E3E1DE] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2" />
          <span className="text-[#8A949C]">~</span>
          <input type="date" value={to} onChange={e => setTo(e.target.value)} className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2" />
          <Select value={dir} onValueChange={v => v !== null && setDir(v)}>
            <SelectTrigger className="h-8 text-[12px] w-24"><SelectValue /></SelectTrigger>
            <SelectContent>{['전체', '출고', '입고'].map(d => <SelectItem key={d} value={d} className="text-[12px]">{d}</SelectItem>)}</SelectContent>
          </Select>
          <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={load}>조회</Button>
          <Input placeholder="검색 (ID/기종/기사)" value={search} onChange={e => setSearch(e.target.value)} className="h-8 text-[12px] w-44" />
          <Button type="button" variant="outline" className="h-8 text-[12px]" disabled={!filtered.length} onClick={() => exportMovements(filtered, from, to)}>엑셀</Button>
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
                <SortTh label="날짜" field="upload_date" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <SortTh label="방향" field="direction" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <SortTh label="기종" field="device_type" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <SortTh label="TRCN_ID" field="trcn_id" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <SortTh label="담당기사" field="driver_name" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <SortTh label="해지" field="is_terminated" sortKey={sortKey} sortDir={sortDir} onSort={toggle} className="px-2 py-1.5 text-center font-semibold" />
                <SortTh label="수리완료" field="is_repair_done" sortKey={sortKey} sortDir={sortDir} onSort={toggle} className="px-2 py-1.5 text-center font-semibold" />
                {perms.canWrite && <th className="px-2 py-1.5 text-center font-semibold">관리</th>}
              </tr></thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr><td colSpan={perms.canWrite ? 8 : 7} className="px-2 py-6 text-center text-[#8A949C]">데이터 없음</td></tr>
                ) : sorted.slice(0, 1500).map(r => (
                  <tr key={r.id} className="border-t border-[#F1F1F0]">
                    <td className="px-2 py-1.5 text-[#2F3941]">{r.upload_date}</td>
                    <td className={`px-2 py-1.5 ${r.direction === 'out' ? 'text-[#0C7A57]' : 'text-[#D60051]'}`}>{r.direction === 'out' ? '출고' : '입고'}</td>
                    <td className="px-2 py-1.5 text-[#111111]">{r.device_type}</td>
                    <td className="px-2 py-1.5 font-mono text-[#2F3941]">{r.trcn_id}</td>
                    <td className="px-2 py-1.5 text-[#5A666F]">{label(r.driver_name)}</td>
                    <td className="px-2 py-1.5 text-center">{r.is_terminated && <span className="text-[10px] font-bold text-[#D60051]">해지</span>}</td>
                    <td className="px-2 py-1.5 text-center">{r.is_repair_done && <span className="text-[10px] font-bold text-[#2F3941]">완료</span>}</td>
                    {perms.canWrite && (
                      <td className="px-2 py-1.5 text-center whitespace-nowrap">
                        <button type="button" title="수정" disabled={busy} onClick={() => setEdit(r)} className="p-0.5 rounded text-[#2F3941] hover:bg-[#F6F6F7]"><Pencil size={12} /></button>
                        <button type="button" title="삭제" disabled={busy} onClick={() => delOne(r.id)} className="px-1 rounded text-[#D60051] hover:bg-[#FCEEF3] text-[13px] leading-none">×</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {filtered.length > 1500 && <div className="text-[10px] text-[#8A949C] p-2 text-center">상위 1500건만 표시 (엑셀로 전체 내보내기)</div>}
          </div>
        </div>
      )}

      {edit && <EditModal rec={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
    </div>
  )
}

function EditModal({ rec, onClose, onSaved }: { rec: TaxiMovement; onClose: () => void; onSaved: () => void }) {
  const [trcn, setTrcn] = useState(rec.trcn_id)
  const [device, setDevice] = useState(rec.device_type)
  const [driver, setDriver] = useState(rec.driver_name ?? '')
  const [terminated, setTerminated] = useState(rec.is_terminated)
  const [repairDone, setRepairDone] = useState(rec.is_repair_done)
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    await fetch(`/api/taxi/movements/${rec.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trcn_id: trcn, device_type: device, driver_name: driver,
        is_terminated: terminated, is_repair_done: repairDone }),
    })
    setBusy(false); onSaved()
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-lg p-4 w-[340px] space-y-3" onClick={e => e.stopPropagation()}>
        <div className="text-[13px] font-bold text-[#111111]">레코드 수정 ({rec.direction === 'out' ? '출고' : '입고'})</div>
        <div>
          <label className="text-[11px] text-[#5A666F] block mb-0.5">TRCN_ID</label>
          <Input value={trcn} onChange={e => setTrcn(e.target.value)} className="h-8 text-[12px]" />
        </div>
        <div className="flex gap-2">
          <div className="flex-1">
            <label className="text-[11px] text-[#5A666F] block mb-0.5">기종</label>
            <Select value={device} onValueChange={v => v !== null && setDevice(v)}>
              <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
              <SelectContent>{TAXI_DEVICE_ORDER.filter(d => d !== '미분류').map(d => <SelectItem key={d} value={d} className="text-[12px]">{d}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {rec.direction === 'out' && (
            <div className="flex-1">
              <label className="text-[11px] text-[#5A666F] block mb-0.5">담당기사</label>
              <Input value={driver} onChange={e => setDriver(e.target.value)} className="h-8 text-[12px]" />
            </div>
          )}
        </div>
        <div className="flex items-center gap-4 text-[12px]">
          {rec.direction === 'in' && (
            <>
              <label className="flex items-center gap-1.5"><Checkbox checked={terminated} onCheckedChange={v => setTerminated(!!v)} /> 해지</label>
              <label className="flex items-center gap-1.5"><Checkbox checked={repairDone} onCheckedChange={v => setRepairDone(!!v)} /> 수리완료(보관)</label>
            </>
          )}
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={onClose}>취소</Button>
          <Button type="button" className="h-8 text-[12px]" disabled={busy} onClick={save}>저장</Button>
        </div>
      </div>
    </div>
  )
}

// ── 탭4: 배송 이력 ────────────────────────────────────────────────────────────
function DeliveryTab({ perms }: { perms: Perms }) {
  const label = useDriverLabel()
  const [from, setFrom] = useState(daysAgo(30))
  const [to, setTo] = useState(kstToday())
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState<TaxiDelivery[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const r = await fetch(`/api/taxi/deliveries?${new URLSearchParams({ from, to, limit: '5000' })}`)
    const d = await r.json()
    setRows(d.data ?? []); setLoading(false)
  }, [from, to])
  useEffect(() => { load() }, [load])

  const filtered = useMemo(() => {
    if (!search.trim()) return rows
    const q = search.toLowerCase()
    return rows.filter(r => [r.trcn_id, r.device_type, r.driver_name, r.dealer_name ?? ''].some(v => String(v).toLowerCase().includes(q)))
  }, [rows, search])

  async function cancel(id: string) {
    if (!confirm('이 배송 기록을 취소(삭제)할까요? 해당 단말기는 다시 기사 재고로 표시됩니다.')) return
    setBusy(true)
    const r = await fetch('/api/taxi/deliveries', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
    })
    if (!r.ok) alert((await r.json().catch(() => ({}))).error ?? '삭제 실패')
    setBusy(false); load()
  }

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-lg border border-[#E3E1DE] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2" />
          <span className="text-[#8A949C]">~</span>
          <input type="date" value={to} onChange={e => setTo(e.target.value)} className="h-8 text-[12px] border border-[#E3E1DE] rounded px-2" />
          <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={load}>조회</Button>
          <Input placeholder="검색 (ID/기종/기사/대리점)" value={search} onChange={e => setSearch(e.target.value)} className="h-8 text-[12px] w-52" />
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
                <th className="px-2 py-1.5 text-left font-semibold">배송일</th>
                <th className="px-2 py-1.5 text-left font-semibold">기종</th>
                <th className="px-2 py-1.5 text-left font-semibold">TRCN_ID</th>
                <th className="px-2 py-1.5 text-left font-semibold">담당기사</th>
                <th className="px-2 py-1.5 text-left font-semibold">대리점</th>
                {perms.canWrite && <th className="px-2 py-1.5 text-center font-semibold">관리</th>}
              </tr></thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr><td colSpan={perms.canWrite ? 6 : 5} className="px-2 py-6 text-center text-[#8A949C]">데이터 없음</td></tr>
                ) : filtered.slice(0, 1500).map(r => (
                  <tr key={r.id} className="border-t border-[#F1F1F0]">
                    <td className="px-2 py-1.5 text-[#2F3941]">{r.delivery_date}</td>
                    <td className="px-2 py-1.5 text-[#111111]">{r.device_type}</td>
                    <td className="px-2 py-1.5 font-mono text-[#2F3941]">{r.trcn_id}</td>
                    <td className="px-2 py-1.5 text-[#5A666F]">{label(r.driver_name)}</td>
                    <td className="px-2 py-1.5 text-[#8A949C]">{r.dealer_name ?? '-'}</td>
                    {perms.canWrite && (
                      <td className="px-2 py-1.5 text-center">
                        <button type="button" title="배송 취소" disabled={busy} onClick={() => cancel(r.id)}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[#D60051] hover:bg-[#FCEEF3] text-[10px]">
                          <Ban size={11} /> 취소
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {filtered.length > 1500 && <div className="text-[10px] text-[#8A949C] p-2 text-center">상위 1500건만 표시</div>}
          </div>
        </div>
      )}
    </div>
  )
}
