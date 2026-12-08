'use client'
// 택시단말현황 > 실적자료 (전월 20일 ~ 당월 19일 청구 기간) · 납품확인서 (기사 앱 전달·회수 기록 검색·다운로드)
import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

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
}
const kstTime = (iso: string) => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(11, 16)
function contents(h: Handover) {
  const m = new Map<string, number>()
  for (const t of h.terminals) m.set(t.device_type, (m.get(t.device_type) ?? 0) + 1)
  return [...[...m].map(([k, v]) => `${k} ${v}대`), ...h.materials.map(x => `${x.item} ${x.qty}`)].join(', ') || '-'
}

export function ConfirmTab() {
  const [from, setFrom] = useState(() => periodOf(currentMonth()).from)
  const [to, setTo] = useState(kstToday)
  const [kind, setKind] = useState<'' | 'delivery' | 'pickup'>('delivery')
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<Handover[]>([])
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)   // 'zip' · 'day' 또는 내려받는 확인서 id
  const [day, setDay] = useState('')   // 업무 마감 엑셀: 'driver_id|날짜'
  const seq = useRef(0)

  useEffect(() => {
    const n = ++seq.current
    setLoading(true); setErr(''); setSel(new Set())
    fetch(`/api/taxi/handovers?${new URLSearchParams({ from, to })}`).then(async r => {
      const d = await r.json()
      if (n !== seq.current) return
      if (!r.ok) { setErr(d.error ?? '조회 실패'); setRows([]) } else setRows(d.data ?? [])
    }).catch(() => n === seq.current && setErr('조회 실패')).finally(() => n === seq.current && setLoading(false))
  }, [from, to])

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
  // 조회한 기록에 있는 기사·날짜 (최근 날짜 먼저)
  const days = useMemo(() => [...new Map(rows.map(h => [`${h.driver_id}|${h.handover_date}`, `${h.handover_date} ${h.driver_name}`]))]
    .sort((a, b) => b[1].localeCompare(a[1])), [rows])
  const dayKey = days.some(([k]) => k === day) ? day : days[0]?.[0] ?? ''
  async function dayClose() {
    const [driver, date] = dayKey.split('|')
    setBusy('day')
    try { await saveResponse(await fetch(`/api/taxi/day-close/xlsx?${new URLSearchParams({ driver, date })}`), '업무마감.xlsx') }
    catch (e) { alert(e instanceof Error ? e.message : '다운로드 실패') }
    finally { setBusy(null) }
  }

  return (
    <div className="space-y-3">
      <div className={`${box} p-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" value={from} onChange={e => e.target.value && setFrom(e.target.value)} className={dateCls} aria-label="시작일" />
          <span className="text-[#8A949C]">~</span>
          <input type="date" value={to} onChange={e => e.target.value && setTo(e.target.value)} className={dateCls} aria-label="종료일" />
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
        <div className="ml-auto flex items-center gap-2">
          <select value={dayKey} onChange={e => setDay(e.target.value)} disabled={!days.length} aria-label="업무 마감 기사·날짜" className={dateCls}>
            {days.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={dayClose} disabled={!dayKey || busy !== null}>
            {busy === 'day' ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : <Download className="size-3.5" />}업무 마감 엑셀
          </Button>
        </div>
      </div>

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
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}
