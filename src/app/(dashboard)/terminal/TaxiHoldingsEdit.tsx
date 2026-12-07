'use client'

// 기사 보유 탭 '수정' 패널 (자재센터·관리자) — 담당 기사 변경 / 보유에서 빼기 / 보유 복구 / 소모품 수량
import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type Driver = { id: string; name: string; full_name: string | null }
type MatRow = { driver_id: string; item_name: string; qty: number }
type Plan =
  | { trcn_id: string; ok: true; out: { driver_name: string | null }; dels: { dealer_name: string | null; delivery_date: string | null; handover_id: string | null }[] }
  | { trcn_id: string; ok: false; why: string }

async function post(body: object) {
  const r = await fetch('/api/taxi/holdings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const d = await r.json().catch(() => ({ error: `서버 응답 오류 (${r.status})` }))
  if (!r.ok || d.error) throw new Error(d.error ?? '처리하지 못했습니다')
  return d
}

const sel = 'h-8 rounded-md border border-[#E3E1DE] bg-white px-2 text-[12px] text-[#111111]'
const Spin = () => <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />

export default function HoldingsEditPanel({ selected, drivers, mats, label, onDone }: {
  selected: string[]                 // 체크한 단말기의 출고 기록 id
  drivers: Driver[]
  mats: MatRow[]
  label: (name: string) => string
  onDone: (msg: string) => void      // 저장 후 목록 새로 받기
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [to, setTo] = useState('')
  const [reason, setReason] = useState('')
  const [nums, setNums] = useState('')
  const [plan, setPlan] = useState<Plan[] | null>(null)
  const [mDriver, setMDriver] = useState('')
  const [mItem, setMItem] = useState('')
  const [mQty, setMQty] = useState('')
  const [mReason, setMReason] = useState('')

  async function run(key: string, body: object, msg: (d: Record<string, number>) => string) {
    setBusy(key); setErr('')
    try { const d = await post(body); onDone(msg(d)); return d }
    catch (e) { setErr(e instanceof Error ? e.message : '처리하지 못했습니다') }
    finally { setBusy(null) }
  }

  const trcns = [...new Set(nums.split(/[^\d]+/).filter(s => s.length >= 6))]
  const ready = plan?.filter(p => p.ok).length ?? 0
  async function preview() {
    setBusy('plan'); setErr(''); setPlan(null)
    try { setPlan((await post({ action: 'restore-plan', trcn_ids: trcns })).plan) }
    catch (e) { setErr(e instanceof Error ? e.message : '확인하지 못했습니다') }
    finally { setBusy(null) }
  }

  const items = [...new Set(mats.map(m => m.item_name))].sort((a, b) => a.localeCompare(b, 'ko'))
  const cur = mats.filter(m => m.driver_id === mDriver && m.item_name === mItem).reduce((s, m) => s + m.qty, 0)

  return (
    <div className="rounded-lg border-2 border-[#D60051]/30 bg-[#FDF5F8] p-3 space-y-3 text-[12px]">
      {err && <div role="alert" className="text-[#D60051] font-semibold">{err}</div>}

      {/* 1. 체크한 단말기 */}
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-[#111111] w-24">선택 {selected.length}대</b>
        <select className={sel} value={to} onChange={e => setTo(e.target.value)} aria-label="옮길 기사">
          <option value="">옮길 기사 선택</option>
          {drivers.map(d => <option key={d.id} value={d.name}>{label(d.name)}</option>)}
        </select>
        <Button type="button" variant="outline" className="h-8 text-[12px] gap-1" disabled={!selected.length || !to || !!busy}
          onClick={() => run('transfer', { action: 'transfer', out_ids: selected, driver_name: to }, d => `담당 기사 변경 ${d.changed}대 → ${label(to)}`)}>
          {busy === 'transfer' && <Spin />} 담당 기사 변경
        </Button>
        <span className="mx-1 h-5 w-px bg-[#E3E1DE]" />
        <Input value={reason} onChange={e => setReason(e.target.value)} placeholder="빼는 사유 (예: 실물 없음)" className="h-8 w-48 text-[12px] bg-white" />
        <Button type="button" variant="outline" className="h-8 text-[12px] gap-1" disabled={!selected.length || !reason.trim() || !!busy}
          onClick={() => run('remove', { action: 'remove', out_ids: selected, reason }, d => `보유에서 ${d.removed}대 뺌 (실적 청구에는 안 잡힘)`)}>
          {busy === 'remove' && <Spin />} 보유에서 빼기
        </Button>
      </div>

      {/* 2. 보유 복구 */}
      <div className="space-y-2 border-t border-[#E3E1DE] pt-3">
        <div className="flex flex-wrap items-start gap-2">
          <b className="text-[#111111] w-24 pt-1.5">보유 복구</b>
          <textarea value={nums} onChange={e => { setNums(e.target.value); setPlan(null) }} rows={2}
            placeholder="단말기 번호 (여러 개는 줄바꿈·쉼표로)" aria-label="복구할 단말기 번호"
            className="flex-1 min-w-56 rounded-md border border-[#E3E1DE] bg-white px-2 py-1.5 font-mono text-[12px]" />
          <Button type="button" variant="outline" className="h-8 text-[12px] gap-1" disabled={!trcns.length || !!busy} onClick={preview}>
            {busy === 'plan' && <Spin />} 확인 ({trcns.length})
          </Button>
        </div>
        {plan && (
          <div className="ml-26 space-y-2">
            <ul className="space-y-0.5">
              {plan.map(p => (
                <li key={p.trcn_id} className={p.ok ? 'text-[#111111]' : 'text-[#8A949C]'}>
                  <span className="font-mono">{p.trcn_id}</span>{' '}
                  {p.ok
                    ? <>→ {label(p.out.driver_name ?? '')} 보유로 복구. 취소할 배송: {p.dels.map(d => `${d.dealer_name ?? '보유 제외'} ${d.delivery_date}${d.handover_id ? ' (기사 앱 서명)' : ''}`).join(', ')}</>
                    : <>복구 안 함: {p.why}</>}
                </li>
              ))}
            </ul>
            <Button type="button" className="h-8 text-[12px] gap-1 bg-[#D60051] hover:bg-[#A3003D] text-white" disabled={!ready || !!busy}
              onClick={async () => { if (await run('restore', { action: 'restore', trcn_ids: trcns }, d => `보유 복구 ${d.restored}대`)) { setNums(''); setPlan(null) } }}>
              {busy === 'restore' && <Spin />} {ready}대 복구 실행
            </Button>
            {plan.some(p => p.ok && p.dels.some(d => d.handover_id)) &&
              <div className="text-[11px] text-[#5A666F]">기사 앱 서명 기록에서는 이 단말기만 빠지고, 남는 게 없으면 그 기록은 무효 처리됩니다.</div>}
          </div>
        )}
      </div>

      {/* 3. 소모품 수량 */}
      <div className="flex flex-wrap items-center gap-2 border-t border-[#E3E1DE] pt-3">
        <b className="text-[#111111] w-24">소모품 수량</b>
        <select className={sel} value={mDriver} onChange={e => setMDriver(e.target.value)} aria-label="기사">
          <option value="">기사</option>
          {drivers.map(d => <option key={d.id} value={d.id}>{label(d.name)}</option>)}
        </select>
        <select className={sel} value={mItem} onChange={e => setMItem(e.target.value)} aria-label="품목">
          <option value="">품목</option>
          {items.map(i => <option key={i} value={i}>{i}</option>)}
        </select>
        {mDriver && mItem && <span className="text-[#5A666F]">지금 {cur}개 →</span>}
        <Input type="number" min={0} value={mQty} onChange={e => setMQty(e.target.value)} placeholder="맞출 수량" className="h-8 w-24 text-[12px] bg-white" />
        <Input value={mReason} onChange={e => setMReason(e.target.value)} placeholder="사유" className="h-8 w-40 text-[12px] bg-white" />
        <Button type="button" variant="outline" className="h-8 text-[12px] gap-1" disabled={!mDriver || !mItem || mQty === '' || !mReason.trim() || !!busy}
          onClick={async () => { if (await run('mat', { action: 'materials', driver_id: mDriver, item_name: mItem, qty: Number(mQty), reason: mReason }, d => `${mItem} ${d.before} → ${d.after}개`)) { setMQty(''); setMReason('') } }}>
          {busy === 'mat' && <Spin />} 저장
        </Button>
      </div>
      <div className="text-[11px] text-[#8A949C]">모든 수정은 출고 기록 메모·인수인계 기록·소모품 원장에 수정한 사람과 날짜가 남습니다. 소모품 수량 수정은 창고 재고를 건드리지 않습니다.</div>
    </div>
  )
}
