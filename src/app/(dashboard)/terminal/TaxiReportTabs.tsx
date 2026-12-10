'use client'
// 택시단말현황 > 실적자료 (전월 20일 ~ 당월 19일 청구 기간) · 납품확인서 (기사 앱 전달·회수 기록 검색·다운로드)
import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Download, ListChecks, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ConfirmItemsDialog } from './TaxiConfirmItems'

const MAX_ZIP = 30   // api/taxi/handovers/zip 과 같은 수
const kstToday = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
/** 실적월 'YYYY-MM' → 전월 20일 ~ 당월 19일 */
function periodOf(month: string) {
  const [y, m] = month.split('-').map(Number)
  return { from: new Date(Date.UTC(y, m - 2, 20)).toISOString().slice(0, 10), to: `${month}-19` }
}
/** 오늘이 속한 실적월 (20일부터는 다음 달 실적) */
function currentMonth() {
  const [y, m, d] = kstToday().split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + (d >= 20 ? 1 : 0), 1)).toISOString().slice(0, 7)
}
async function saveResponse(res: Response, fallback: string) {
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? '다운로드 실패')
  const cd = res.headers.get('Content-Disposition') ?? ''
  const name = decodeURIComponent(cd.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? fallback)
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
const box = 'bg-white rounded-lg border border-[#E3E1DE]'
const dateCls = 'h-8 text-[12px] border border-[#E3E1DE] rounded px-2'
function Loading({ text = '불러오는 중…' }: { text?: string }) {
  return <div role="status" className="flex items-center justify-center gap-2 py-8 text-[12px] text-[#8A949C]"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" />{text}</div>
}

// ── 실적자료 ──────────────────────────────────────────────────────────────────
interface Summary { from: string; to: string; total: number; devices: Record<string, number>; swaps: Record<string, number>; materials: { item: string; qty: number }[]; dealers: number }

export function PerformanceTab() {
  const [month, setMonth] = useState(currentMonth)
  const [range, setRange] = useState(() => periodOf(currentMonth()))
  const [sum, setSum] = useState<Summary | null>(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)

  useEffect(() => {
    const n = ++seq.current
    setLoading(true); setErr('')
    fetch(`/api/taxi/performance?${new URLSearchParams(range)}`).then(async r => {
      const d = await r.json()
      if (n !== seq.current) return
      if (!r.ok) { setErr(d.error ?? '조회 실패'); setSum(null) } else setSum(d)
    }).catch(() => n === seq.current && setErr('조회 실패')).finally(() => n === seq.current && setLoading(false))
  }, [range])

  async function download() {
    setBusy(true)
    try { await saveResponse(await fetch(`/api/taxi/performance?${new URLSearchParams({ ...range, format: 'xlsx' })}`), '택시실적자료.xlsx') }
    catch (e) { alert(e instanceof Error ? e.message : '다운로드 실패') }
    finally { setBusy(false) }
  }

  return (
    <div className="space-y-3">
      <div className={`${box} p-3 space-y-2`}>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-[12px] font-semibold text-[#2F3941]">실적월</label>
          <input type="month" value={month} onChange={e => { if (!e.target.value) return; setMonth(e.target.value); setRange(periodOf(e.target.value)) }} className={dateCls} />
          <input type="date" value={range.from} onChange={e => e.target.value && setRange(r => ({ ...r, from: e.target.value }))} className={dateCls} aria-label="시작일" />
          <span className="text-[#8A949C]">~</span>
          <input type="date" value={range.to} onChange={e => e.target.value && setRange(r => ({ ...r, to: e.target.value }))} className={dateCls} aria-label="종료일" />
          <Button type="button" className="h-8 text-[12px] ml-auto" onClick={download} disabled={busy || loading || !sum}>
            {busy ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : <Download className="size-3.5" />}
            {busy ? '엑셀 만드는 중…' : '실적자료 엑셀 다운로드'}
          </Button>
        </div>
        <p className="text-[11px] text-[#8A949C]">청구 기간은 전월 20일 ~ 당월 19일. 단말기는 배송 이력(수기 등록 + 기사 앱) 전체, 소모품·대폐차는 기사 앱 전달 기록 기준입니다.</p>
      </div>

      {loading ? <Loading /> : err ? (
        <div className={`${box} p-4 text-[12px] text-[#C2410C]`}>{err}</div>
      ) : sum && (
        <div className={`${box} p-4 space-y-3`}>
          <p className="text-[13px] font-bold text-[#2F3941]">{sum.from} ~ {sum.to} · 대리점 {sum.dealers}곳</p>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(sum.devices).map(([k, v]) => (
              <span key={k} className="px-2 py-0.5 rounded bg-[#F1F1F0] text-[11px] text-[#2F3941]">{k} <b data-guest-blur className="text-[#D60051]">{v}</b></span>
            ))}
            <span className="px-2 py-0.5 rounded bg-[#F1F1F0] text-[11px] text-[#2F3941]">단말기 합계 <b className="text-[#D60051]">{sum.total}</b></span>
            {Object.entries(sum.swaps).filter(([, n]) => n > 0).map(([k, n]) => <span key={k} className="px-2 py-0.5 rounded bg-[#F1F1F0] text-[11px] text-[#2F3941]">대폐차({k}) <b className="text-[#D60051]">{n}</b></span>)}
          </div>
          {sum.materials.length > 0 ? (
            <div className="overflow-x-auto rounded border border-[#E3E1DE]">
              <table className="w-full text-[11px]">
                <thead><tr className="bg-[#F6F6F7] text-[#5A666F]"><th className="px-2 py-1.5 text-left font-semibold">소모품</th><th className="px-2 py-1.5 text-right font-semibold">수량</th></tr></thead>
                <tbody>{sum.materials.map(m => (
                  <tr key={m.item} className="border-t border-[#E3E1DE]"><td className="px-2 py-1">{m.item}</td><td className="px-2 py-1 text-right tabular-nums">{m.qty}</td></tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="text-[11px] text-[#8A949C]">이 기간 기사 앱으로 전달한 소모품이 없습니다.</p>}
        </div>
      )}
    </div>
  )
}

// ── 납품확인서 ────────────────────────────────────────────────────────────────
interface Handover {
  id: string; kind: 'delivery' | 'pickup'; handover_date: string; signed_at: string; driver_id: string; driver_name: string; dealer_name: string
  terminals: { trcn_id: string; device_type: string }[]; materials: { item: string; qty: number }[]; dealer_signer_name: string; status: string
  replacements?: { device_type?: string; qty?: number }[] | null
}
const kstTime = (iso: string) => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(11, 16)
function contents(h: Handover) {
  const m = new Map<string, number>()
  for (const t of h.terminals) m.set(t.device_type, (m.get(t.device_type) ?? 0) + 1)
  return [...[...m].map(([k, v]) => `${k} ${v}대`), ...h.materials.map(x => `${x.item} ${x.qty}`)].join(', ') || '-'
}

/** 기사 앱 전달·회수 기록 (전달일 from~to). 확인서 탭과 업무 마감 내역이 같이 씀 */
function useHandovers(from: string, to: string, tick = 0) {   // tick 이 바뀌면 다시 불러옴
  const k = `${from}|${to}`
  const [got, setGot] = useState<{ k: string; rows: Handover[] }>({ k: '', rows: [] })
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const seq = useRef(0)
  useEffect(() => {
    const n = ++seq.current
    setLoading(true); setErr('')
    fetch(`/api/taxi/handovers?${new URLSearchParams({ from, to })}`).then(async r => {
      const d = await r.json()
      if (n !== seq.current) return
      if (!r.ok) setErr(d.error ?? '조회 실패')
      else setGot({ k: `${from}|${to}`, rows: d.data ?? [] })
    }).catch(() => n === seq.current && setErr('조회 실패')).finally(() => n === seq.current && setLoading(false))
  }, [from, to, tick])
  // 기간이 바뀌면 새 기록이 올 때까지 옛 기간 행은 안 보여 줌 (같은 기간 1분 새로고침 중엔 그대로)
  const rows = got.k === k ? got.rows : []
  return { rows, loading: loading && got.k !== k, err: got.k === k ? '' : err }
}

export function ConfirmTab({ canWrite = false, canDelete = false }: { canWrite?: boolean; canDelete?: boolean }) {
  const [editItems, setEditItems] = useState(false)
  const [from, setFrom] = useState(() => periodOf(currentMonth()).from)
  const [to, setTo] = useState(kstToday)
  const [kind, setKind] = useState<'' | 'delivery' | 'pickup'>('delivery')
  const [q, setQ] = useState('')
  const [tick, setTick] = useState(0)
  const { rows, loading, err } = useHandovers(from, to, tick)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)   // 'zip' 또는 내려받는 확인서 id (선택은 기간 바꿀 때 비움)

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return rows.filter(h => (!kind || h.kind === kind) && (!s ||
      [h.dealer_name, h.driver_name, h.dealer_signer_name, ...h.terminals.map(t => t.trcn_id)].some(v => (v ?? '').toLowerCase().includes(s))))
  }, [rows, kind, q])
  const all = shown.length > 0 && shown.every(h => sel.has(h.id))
  const toggle = (id: string) => setSel(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  async function one(h: Handover) {
    setBusy(h.id)
    try { await saveResponse(await fetch(`/api/taxi/handovers/${h.id}/xlsx`), '확인서.xlsx') }
    catch (e) { alert(e instanceof Error ? e.message : '다운로드 실패') }
    finally { setBusy(null) }
  }
  async function zip() {
    const ids = shown.filter(h => sel.has(h.id)).map(h => h.id)
    if (ids.length > MAX_ZIP) { alert(`한 번에 ${MAX_ZIP}건까지 받을 수 있습니다. 기간이나 검색으로 줄여 주세요.`); return }
    setBusy('zip')
    try { await saveResponse(await fetch('/api/taxi/handovers/zip', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) }), '택시확인서.zip') }
    catch (e) { alert(e instanceof Error ? e.message : '다운로드 실패') }
    finally { setBusy(null) }
  }
  const nSel = shown.filter(h => sel.has(h.id)).length
  // 삭제 (관리자·자재파트): 기록은 무효로 남고, 단말기는 기사 보유로·소모품 원장은 되돌림
  async function remove(h: Handover) {
    const what = `${h.handover_date} ${h.kind === 'delivery' ? '납품' : '불량'} · ${h.dealer_name} · ${h.driver_name}\n${contents(h)}`
    const reason = prompt(`이 기록을 삭제할까요?\n\n${what}\n\n단말기는 기사 보유로 돌아가고 소모품 원장도 되돌립니다.\n삭제 사유를 적어 주세요.`)?.trim()
    if (!reason) return
    setBusy(h.id)
    try {
      const r = await fetch(`/api/taxi/handovers/${h.id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) })
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? '삭제 실패')
      setSel(s => { const n = new Set(s); n.delete(h.id); return n }); setTick(t => t + 1)
    } catch (e) { alert(e instanceof Error ? e.message : '삭제 실패') }
    finally { setBusy(null) }
  }

  return (
    <div className="space-y-3">
      <div className={`${box} p-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" value={from} onChange={e => { if (e.target.value) { setFrom(e.target.value); setSel(new Set()) } }} className={dateCls} aria-label="시작일" />
          <span className="text-[#8A949C]">~</span>
          <input type="date" value={to} onChange={e => { if (e.target.value) { setTo(e.target.value); setSel(new Set()) } }} className={dateCls} aria-label="종료일" />
          <div className="flex rounded border border-[#E3E1DE] overflow-hidden">
            {([['delivery', '납품'], ['pickup', '불량'], ['', '전체']] as const).map(([k, l]) => (
              <button key={l} type="button" onClick={() => setKind(k)}
                className={`h-8 px-3 text-[12px] font-semibold transition-colors ${kind === k ? 'bg-[#D60051] text-white' : 'bg-white text-[#5A666F] hover:bg-[#F6F6F7]'}`}>{l}</button>
            ))}
          </div>
          <Input placeholder="대리점 · 기사 · 받은 분 · 단말기번호" value={q} onChange={e => setQ(e.target.value)} className="h-8 text-[12px] w-60" />
          <span className="text-[11px] text-[#8A949C] ml-auto">{shown.length}건</span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <label className="flex items-center gap-1.5 text-[12px] font-semibold text-[#5A666F]">
          <input type="checkbox" checked={all} onChange={() => setSel(all ? new Set() : new Set(shown.map(h => h.id)))} className="size-4" />전체 선택
        </label>
        <Button type="button" className="h-8 text-[12px]" onClick={zip} disabled={!nSel || busy !== null}>
          {busy === 'zip' ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : <Download className="size-3.5" />}
          {busy === 'zip' ? '묶는 중…' : `선택 다운로드 (ZIP)${nSel ? ` ${nSel}건` : ''}`}
        </Button>
        {nSel > MAX_ZIP && <span className="text-[11px] text-[#C2410C]">한 번에 {MAX_ZIP}건까지</span>}
        {canWrite && (
          <Button type="button" variant="outline" className="h-8 text-[12px] ml-auto" onClick={() => setEditItems(true)}>
            <ListChecks className="size-3.5" />납품확인서 소모품 줄 편집
          </Button>
        )}
      </div>
      {editItems && <ConfirmItemsDialog onClose={() => setEditItems(false)} />}

      {loading ? <Loading /> : err ? (
        <div className={`${box} p-4 text-[12px] text-[#C2410C]`}>{err}</div>
      ) : !shown.length ? (
        <div className={`${box} py-8 text-center text-[12px] text-[#8A949C]`}>기사 앱으로 기록된 확인서가 없습니다.</div>
      ) : (
        <div className={`${box} overflow-x-auto`}>
          <table className="w-full text-[11px]">
            <thead><tr className="bg-[#F6F6F7] text-[#5A666F]">
              <th className="w-8 px-2 py-1.5" />
              <th className="px-2 py-1.5 text-left font-semibold">일시</th>
              <th className="px-2 py-1.5 text-left font-semibold">구분</th>
              <th className="px-2 py-1.5 text-left font-semibold">대리점</th>
              <th className="px-2 py-1.5 text-left font-semibold">기사</th>
              <th className="px-2 py-1.5 text-left font-semibold">내역</th>
              <th className="px-2 py-1.5 text-left font-semibold">받은/건넨 분</th>
              <th className="px-2 py-1.5 text-center font-semibold">확인서</th>
            </tr></thead>
            <tbody>{shown.map(h => (
              <tr key={h.id} className="border-t border-[#E3E1DE] hover:bg-[#FAFAF9]">
                <td className="px-2 py-1.5 text-center"><input type="checkbox" checked={sel.has(h.id)} onChange={() => toggle(h.id)} className="size-4" aria-label={`${h.dealer_name} 선택`} /></td>
                <td className="px-2 py-1.5 whitespace-nowrap tabular-nums">{h.handover_date} {kstTime(h.signed_at)}</td>
                <td className="px-2 py-1.5"><span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${h.kind === 'delivery' ? 'bg-[#E8F3EC] text-[#1F7A3E]' : 'bg-[#FDECEC] text-[#B42318]'}`}>{h.kind === 'delivery' ? '납품' : '불량'}</span></td>
                <td className="px-2 py-1.5 font-semibold text-[#2F3941]">{h.dealer_name}</td>
                <td className="px-2 py-1.5">{h.driver_name}</td>
                <td className="px-2 py-1.5 text-[#5A666F]">{contents(h)}{h.status === 'needs_review' && <span className="ml-1 text-[#C2410C] font-semibold">확인 필요</span>}</td>
                <td className="px-2 py-1.5">{h.dealer_signer_name}</td>
                <td className="px-2 py-1.5 text-center">
                  <button type="button" onClick={() => one(h)} disabled={busy !== null}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold text-[#D60051] ring-1 ring-[#F3C1D3] hover:bg-[#FDF2F6] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[#D60051]">
                    {busy === h.id ? <Loader2 className="size-3 animate-spin motion-reduce:animate-none" /> : <Download className="size-3" />}엑셀
                  </button>
                  {canDelete && (
                    <button type="button" onClick={() => remove(h)} disabled={busy !== null} aria-label={`${h.dealer_name} 기록 삭제`}
                      className="ml-1 inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold text-[#B42318] ring-1 ring-[#F5C2C0] hover:bg-[#FDECEC] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[#B42318]">
                      <Trash2 className="size-3" />삭제
                    </button>
                  )}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── 업무 마감 내역 (현황 탭 아래): 기사 앱 기록을 기사·날짜별 한 줄로. 기사가 전달·회수할 때마다 그날 줄이 채워짐
interface DayRow {
  key: string; driver_id: string; driver: string; date: string; dealers: Set<string>
  del: { device_type: string }[]; pick: { device_type: string }[]; mats: Map<string, number>; pickMats: Map<string, number>; swaps: number; reviews: number
}
const DEVICE_ORDER = ['T600', 'T600(지방)', 'T300']
function devText(ts: { device_type: string }[]) {
  const m = new Map<string, number>()
  for (const t of ts) m.set(t.device_type, (m.get(t.device_type) ?? 0) + 1)
  const rank = (k: string) => DEVICE_ORDER.indexOf(k) + 1 || 99
  return [...m].sort((a, b) => rank(a[0]) - rank(b[0])).map(([k, v]) => `${k} ${v}`).join(' · ') || '-'
}
const matText = (m: Map<string, number>) => [...m].map(([k, v]) => `${k} ${v}`).join(', ') || '-'
const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v)

export function DayCloseTable() {
  const [from, setFrom] = useState(() => periodOf(currentMonth()).from)
  const [to, setTo] = useState(kstToday)
  const { rows, loading, err } = useHandovers(from, to)
  const [busy, setBusy] = useState<string | null>(null)

  const days = useMemo(() => {
    const m = new Map<string, DayRow>()
    for (const h of rows) {
      const key = `${h.driver_id}|${h.handover_date}`
      let d = m.get(key)
      if (!d) m.set(key, d = { key, driver_id: h.driver_id, driver: h.driver_name, date: h.handover_date, dealers: new Set(), del: [], pick: [], mats: new Map(), pickMats: new Map(), swaps: 0, reviews: 0 })
      d.dealers.add(h.dealer_name)
      ;(h.kind === 'delivery' ? d.del : d.pick).push(...h.terminals)
      for (const x of h.materials) add(h.kind === 'delivery' ? d.mats : d.pickMats, x.item, x.qty)
      d.swaps += (h.replacements ?? []).reduce((a, r) => a + (r.qty == null ? 1 : Number(r.qty) || 0), 0)   // qty 없는 형태({serial, car_no})는 한 줄 = 1대
      if (h.status === 'needs_review') d.reviews++
    }
    return [...m.values()].sort((a, b) => b.date.localeCompare(a.date) || a.driver.localeCompare(b.driver))
  }, [rows])

  async function download(d: DayRow) {
    setBusy(d.key)
    try { await saveResponse(await fetch(`/api/taxi/day-close/xlsx?${new URLSearchParams({ driver: d.driver_id, date: d.date })}`), '업무마감내역서.xlsx') }
    catch (e) { alert(e instanceof Error ? e.message : '다운로드 실패') }
    finally { setBusy(null) }
  }

  const th = 'px-2 py-1.5 text-left font-semibold whitespace-nowrap'
  return (
    <div className={`${box} p-4 space-y-3`}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[13px] font-bold text-[#111111]">📋 업무 마감 내역 <span className="text-[#8A949C] font-normal">({days.length})</span></div>
        <div className="ml-auto flex items-center gap-2">
          <input type="date" value={from} onChange={e => e.target.value && setFrom(e.target.value)} className={dateCls} aria-label="시작일" />
          <span className="text-[#8A949C]">~</span>
          <input type="date" value={to} onChange={e => e.target.value && setTo(e.target.value)} className={dateCls} aria-label="종료일" />
        </div>
      </div>
      {loading ? <Loading /> : err ? (
        <div className="text-[12px] text-[#C2410C]">{err}</div>
      ) : !days.length ? (
        <div className="text-[11px] text-[#8A949C] py-3 text-center bg-[#F6F6F7] rounded">이 기간 기사 앱 기록이 없습니다.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[11px]">
            <thead><tr className="bg-[#F6F6F7] text-[#5A666F]">
              <th className={th}>날짜</th><th className={th}>기사</th><th className={`${th} text-right`}>대리점</th>
              <th className={th}>납품</th><th className={th}>납품 소모품</th><th className={`${th} text-right`}>대폐차</th>
              <th className={th}>불량입고</th><th className={th}>회수 자재</th><th className={`${th} text-center`}>내역서</th>
            </tr></thead>
            <tbody>{days.map(d => (
              <tr key={d.key} className="border-t border-[#E3E1DE] hover:bg-[#FAFAF9] align-top">
                <td className="px-2 py-1.5 whitespace-nowrap tabular-nums">{d.date}</td>
                <td className="px-2 py-1.5 whitespace-nowrap font-semibold text-[#2F3941]">{d.driver}
                  {d.reviews > 0 && <span className="ml-1 text-[#C2410C] font-semibold">확인 필요 {d.reviews}</span>}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{d.dealers.size}곳</td>
                <td className="px-2 py-1.5 whitespace-nowrap">{devText(d.del)}</td>
                <td className="px-2 py-1.5 text-[#5A666F]">{matText(d.mats)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{d.swaps || '-'}</td>
                <td className="px-2 py-1.5 whitespace-nowrap">{devText(d.pick)}</td>
                <td className="px-2 py-1.5 text-[#5A666F]">{matText(d.pickMats)}</td>
                <td className="px-2 py-1.5 text-center">
                  <button type="button" onClick={() => download(d)} disabled={busy !== null} aria-label={`${d.date} ${d.driver} 업무 마감 내역서 받기`}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold text-[#D60051] ring-1 ring-[#F3C1D3] hover:bg-[#FDF2F6] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[#D60051]">
                    {busy === d.key ? <Loader2 className="size-3 animate-spin motion-reduce:animate-none" /> : <Download className="size-3" />}엑셀
                  </button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── 현황 탭: 업무 마감 엑셀의 자재물류현황 표를 화면에 그대로 (기사 앱이 만든 엑셀을 표로 바꿔 보여 줌, 1분마다 새로)
//   held = 기사 이름 → 지금 보유 양품 'T600.T300' (오늘 표의 재고수량 칸)
type Grid = { rows: string[][]; merges: string[] }
const REFRESH_MS = 60_000
const cellRef = (ref: string) => {
  const m = ref.match(/^([A-Z]+)(\d+)$/)!
  return { r: Number(m[2]), c: [...m[1]].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) }
}

function SheetTable({ rows, merges }: Grid) {
  const FIRST = 3   // 1·2행 = 제목·날짜(위에 글자로), 3행부터 표
  const span = new Map<string, { rs: number; cs: number }>(), covered = new Set<string>()
  for (const m of merges) {
    const [a, b] = m.split(':').map(cellRef)
    if (a.r < FIRST) continue
    span.set(`${a.r}:${a.c}`, { rs: b.r - a.r + 1, cs: b.c - a.c + 1 })
    for (let r = a.r; r <= b.r; r++) for (let c = a.c; c <= b.c; c++) if (r !== a.r || c !== a.c) covered.add(`${r}:${c}`)
  }
  return (
    <div className="space-y-1">
      <div className="text-[14px] font-bold text-[#111111]">{rows[0]?.[0]}</div>
      <div className="text-[12px] text-[#5A666F]">{rows[1]?.[0]}</div>
      <div className="overflow-x-auto">
        <table className="border-collapse text-[11px]">
          <tbody>{rows.slice(FIRST - 1).map((row, i) => {
            const r = FIRST + i
            // 양식 줄: 3~5 머리글, 15 물류합계, 16~17 재고수량
            const tone = r <= 5 ? 'bg-[#F6F6F7] font-semibold text-[#5A666F]' : r >= 15 ? 'bg-[#FDF5F8] font-semibold' : ''
            return <tr key={r}>{row.map((v, ci) => {
              const c = ci + 1, k = `${r}:${c}`
              if (covered.has(k)) return null
              const sp = span.get(k)
              return <td key={k} rowSpan={sp?.rs} colSpan={sp?.cs}
                className={`border border-[#E3E1DE] px-1.5 py-1 whitespace-pre-line tabular-nums ${c === 1 ? 'text-left min-w-24' : 'text-center min-w-8'} ${tone}`}>{v}</td>
            })}</tr>
          })}</tbody>
        </table>
      </div>
    </div>
  )
}

export function LiveStatusSheet({ held }: { held: Record<string, string> }) {
  const [date, setDate] = useState(kstToday)
  const [tick, setTick] = useState(0)
  useEffect(() => { const t = setInterval(() => setTick(n => n + 1), REFRESH_MS); return () => clearInterval(t) }, [])
  const { rows, loading: hLoading, err: hErr } = useHandovers(date, date, tick)
  const drivers = useMemo(() => [...new Map(rows.map(h => [h.driver_id, h.driver_name]))].sort((a, b) => a[1].localeCompare(b[1])), [rows])
  const [pick, setPick] = useState('')
  const [driver, name] = drivers.find(([id]) => id === pick) ?? drivers[0] ?? ['', '']
  const h = date === kstToday() ? held[name] ?? '0.0' : '0.0'
  const key = `${driver}|${date}|${h}`
  const [res, setRes] = useState<{ key: string; grid?: Grid; err?: string; at?: string; stale?: string } | null>(null)

  useEffect(() => {
    if (!driver) return
    let alive = true
    fetch(`/api/taxi/day-close/xlsx?${new URLSearchParams({ driver, date, held: h, view: 'grid' })}`).then(async r => {
      const d = await r.json().catch(() => ({}))
      if (!alive) return
      if (r.ok) setRes({ key, grid: d, at: new Date(Date.now() + 9 * 3600_000).toISOString().slice(11, 16) })
      else fail(d.error ?? '불러오기 실패')
    }).catch(() => alive && fail('불러오기 실패'))
    // 1분 새로고침이 실패해도 보던 표는 그대로 두고 '새로 고침 실패'만 표시
    function fail(err: string) { setRes(p => (p?.key === key && p.grid ? { ...p, stale: err } : { key, err })) }
    return () => { alive = false }
  }, [driver, date, h, key, tick])

  const cur = res?.key === key ? res : null
  const [busy, setBusy] = useState(false)
  async function download() {
    setBusy(true)
    try { await saveResponse(await fetch(`/api/taxi/day-close/xlsx?${new URLSearchParams({ driver, date, held: h })}`), '업무마감내역서.xlsx') }
    catch (e) { alert(e instanceof Error ? e.message : '다운로드 실패') }
    finally { setBusy(false) }
  }
  return (
    <div className={`${box} p-4 space-y-3`}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[13px] font-bold text-[#111111]">📊 자재 물류 현황 <span className="text-[#8A949C] font-normal text-[11px]">업무 마감 엑셀과 같은 표 · 1분마다 새로{cur?.at ? ` (${cur.at} 기준)` : ''}</span>{cur?.stale && <span className="ml-2 text-[11px] font-normal text-[#C2410C]">새로 고침 실패 — 1분 뒤 다시 시도</span>}</div>
        <div className="ml-auto flex items-center gap-2">
          <input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} className={dateCls} aria-label="날짜" />
          <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={download} disabled={!driver || busy}>
            {busy ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : <Download className="size-3.5" />}마감내역서 받기
          </Button>
        </div>
      </div>
      {drivers.length > 0 && (
        <div role="tablist" aria-label="기사" className="flex flex-wrap gap-1 border-b border-[#E3E1DE]">
          {drivers.map(([id, n]) => (
            <button key={id} type="button" role="tab" aria-selected={id === driver} onClick={() => setPick(id)}
              className={`-mb-px h-8 px-3 text-[12px] font-semibold border-b-2 transition-colors focus-visible:outline-2 focus-visible:outline-[#D60051] ${id === driver ? 'border-[#D60051] text-[#D60051]' : 'border-transparent text-[#5A666F] hover:text-[#2F3941]'}`}>{n}</button>
          ))}
        </div>
      )}
      {!driver ? (hLoading ? <Loading /> : hErr ? <div className="text-[12px] text-[#C2410C]">{hErr}</div> : (
        <div className="text-[11px] text-[#8A949C] py-3 text-center bg-[#F6F6F7] rounded">이 날 기사 앱 기록이 없습니다.</div>)
      ) : !cur ? <Loading /> : cur.err ? (
        <div className="text-[12px] text-[#C2410C]">{cur.err}</div>
      ) : <SheetTable {...cur.grid!} />}
    </div>
  )
}
