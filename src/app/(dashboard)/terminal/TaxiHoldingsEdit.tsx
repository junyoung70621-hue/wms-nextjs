'use client'

// 기사 보유 탭 고치기 창 (자재센터·관리자) — 서버: /api/taxi/holdings
//   FixDialog: 고른 단말기 → 다른 기사에게 옮기기 / 보유 목록에서 빼기
//   RestoreDialog: 목록에서 사라진 단말기를 번호로 다시 기사 보유로
//   MaterialsDialog: 기사 소모품 수량을 표에서 숫자만 바꿔 맞춤
import { useEffect, useId, useState, type ReactNode } from 'react'
import { Loader2, X, Check, ArrowRightLeft, MinusCircle, RotateCcw, Package } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export type Driver = { id: string; name: string; full_name: string | null }
export type FixRow = { out_id: string; driver: string; trcn_id: string; device_type: string }
type MatRow = { driver_id: string; item_name: string; qty: number }
type Plan =
  | { trcn_id: string; ok: true; out: { driver_name: string | null }; dels: { dealer_name: string | null; delivery_date: string | null; handover_id: string | null }[] }
  | { trcn_id: string; ok: false; why: string }
type Label = (name: string) => string

async function post(body: object) {
  const r = await fetch('/api/taxi/holdings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const d = await r.json().catch(() => ({ error: `서버 응답 오류 (${r.status})` }))
  if (!r.ok || d.error) throw new Error(d.error ?? '처리하지 못했습니다')
  return d
}
const errText = (e: unknown) => (e instanceof Error ? e.message : '처리하지 못했습니다')
const Spin = () => <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
const selCls = 'h-9 w-full rounded-md border border-[#E3E1DE] bg-white px-2 text-[13px] text-[#111111]'

export function Modal({ title, icon, onClose, children, footer, wide }: { title: string; icon: ReactNode; onClose: () => void; children: ReactNode; footer: ReactNode; wide?: boolean }) {
  const id = useId()
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby={id} className={`bg-white rounded-lg ${wide ? 'w-[1040px]' : 'w-[480px]'} max-w-full my-8`} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E3E1DE]">
          <h2 id={id} className="text-[14px] font-bold text-[#111111] flex items-center gap-1.5">{icon} {title}</h2>
          <button type="button" onClick={onClose} aria-label="닫기" className="p-1 rounded text-[#5A666F] hover:bg-[#F1F1F0]"><X size={16} /></button>
        </div>
        <div className="p-4 space-y-4 text-[13px]">{children}</div>
        <div className="flex justify-end gap-2 px-4 py-3 border-t border-[#E3E1DE]">{footer}</div>
      </div>
    </div>
  )
}

function Choice({ on, onClick, icon, title, sub }: { on: boolean; onClick: () => void; icon: ReactNode; title: string; sub: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`text-left rounded-lg border-2 p-3 transition-colors ${on ? 'border-[#D60051] bg-[#FDF5F8]' : 'border-[#E3E1DE] hover:border-[#8A949C]'}`}>
      <span className="flex items-center gap-1.5 font-bold text-[#111111]">{icon} {title}</span>
      <span className="block mt-0.5 text-[12px] text-[#5A666F]">{sub}</span>
    </button>
  )
}

const REASONS = ['실물 없음', '자재센터로 반납', '테스트로 넣은 기록']

// ── 단말기 고치기 (1대 또는 체크한 여러 대) ───────────────────────────────────
export function FixDialog({ rows, drivers, label, onClose, onDone }: {
  rows: FixRow[]; drivers: Driver[]; label: Label; onClose: () => void; onDone: (msg: string) => void
}) {
  const [mode, setMode] = useState<'move' | 'remove' | null>(null)
  const [to, setTo] = useState('')
  const [reason, setReason] = useState('')
  const [etc, setEtc] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const owners = new Set(rows.map(r => r.driver))
  const why = reason === '기타' ? etc.trim() : reason
  const ready = mode === 'move' ? !!to : mode === 'remove' ? !!why : false

  async function save() {
    setBusy(true); setErr('')
    try {
      const ids = rows.map(r => r.out_id)
      if (mode === 'move') { const d = await post({ action: 'transfer', out_ids: ids, driver_name: to }); onDone(`${d.changed}대를 ${label(to)} 보유로 옮겼습니다.`) }
      else { const d = await post({ action: 'remove', out_ids: ids, reason: why }); onDone(`${d.removed}대를 보유 목록에서 뺐습니다 (사유: ${why}).`) }
    } catch (e) { setErr(errText(e)); setBusy(false) }
  }

  return (
    <Modal title={rows.length === 1 ? `단말기 고치기 — ${rows[0].trcn_id}` : `단말기 ${rows.length}대 고치기`} icon={<ArrowRightLeft size={15} />} onClose={onClose}
      footer={<>
        <Button type="button" variant="outline" className="h-9 text-[13px]" onClick={onClose}>취소</Button>
        <Button type="button" className="h-9 text-[13px] gap-1 bg-[#D60051] hover:bg-[#A3003D] text-white" disabled={!ready || busy} onClick={save}>
          {busy && <Spin />} 저장
        </Button>
      </>}>
      <div className="rounded-md bg-[#F6F6F7] px-3 py-2 max-h-28 overflow-y-auto">
        {rows.map(r => <div key={r.out_id}><span className="font-mono">{r.trcn_id}</span> <span className="text-[#5A666F]">{r.device_type}, 지금 {label(r.driver)}</span></div>)}
      </div>
      <div>
        <div className="font-bold text-[#111111] mb-2">어떻게 고칠까요?</div>
        <div className="grid grid-cols-2 gap-2">
          <Choice on={mode === 'move'} onClick={() => setMode('move')} icon={<ArrowRightLeft size={14} />} title="다른 기사에게 옮기기" sub="실제로는 다른 기사가 가지고 있어요" />
          <Choice on={mode === 'remove'} onClick={() => setMode('remove')} icon={<MinusCircle size={14} />} title="보유 목록에서 빼기" sub="기사가 실제로 가지고 있지 않아요" />
        </div>
      </div>
      {mode === 'move' && (
        <label className="block space-y-1">
          <span className="text-[12px] text-[#5A666F]">어느 기사에게 옮길까요?</span>
          <select className={selCls} value={to} onChange={e => setTo(e.target.value)}>
            <option value="">기사 고르기</option>
            {drivers.filter(d => !(owners.size === 1 && owners.has(d.name))).map(d => <option key={d.id} value={d.name}>{label(d.name)}</option>)}
          </select>
        </label>
      )}
      {mode === 'remove' && (
        <div className="space-y-2">
          <div className="text-[12px] text-[#5A666F]">빼는 사유</div>
          <div className="flex flex-wrap gap-1.5">
            {[...REASONS, '기타'].map(r => (
              <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)}
                className={`h-8 px-3 rounded-full border text-[12px] transition-colors ${reason === r ? 'border-[#D60051] bg-[#D60051] text-white' : 'border-[#E3E1DE] text-[#2F3941] hover:border-[#8A949C]'}`}>{r}</button>
            ))}
          </div>
          {reason === '기타' && <Input autoFocus value={etc} onChange={e => setEtc(e.target.value)} placeholder="사유를 적어 주세요" className="h-9 text-[13px]" />}
          <p className="text-[12px] text-[#96620A]">대리점에 준 단말기라면 여기서 빼지 말고 현황 탭의 배송완료 처리를 쓰세요. 여기서 뺀 단말기는 실적(청구)에 잡히지 않습니다.</p>
        </div>
      )}
      {err && <div role="alert" className="text-[12px] font-semibold text-[#D60051]">{err}</div>}
    </Modal>
  )
}

// ── 단말기 되돌리기 (목록에서 사라진 단말기 → 다시 기사 보유) ─────────────────
export function RestoreDialog({ label, onClose, onDone }: { label: Label; onClose: () => void; onDone: (msg: string) => void }) {
  const [nums, setNums] = useState('')
  const [plan, setPlan] = useState<Plan[] | null>(null)
  const [busy, setBusy] = useState<'plan' | 'run' | null>(null)
  const [err, setErr] = useState('')
  const trcns = [...new Set(nums.split(/\D+/).filter(s => s.length >= 6))]
  const ready = plan?.filter(p => p.ok).length ?? 0

  async function check() {
    setBusy('plan'); setErr('')
    try { setPlan((await post({ action: 'restore-plan', trcn_ids: trcns })).plan) } catch (e) { setErr(errText(e)) }
    setBusy(null)
  }
  async function run() {
    setBusy('run'); setErr('')
    try { const d = await post({ action: 'restore', trcn_ids: trcns }); onDone(`${d.restored}대를 기사 보유로 되돌렸습니다.`) }
    catch (e) { setErr(errText(e)); setBusy(null) }
  }

  return (
    <Modal title="단말기 되돌리기" icon={<RotateCcw size={15} />} onClose={onClose}
      footer={<>
        <Button type="button" variant="outline" className="h-9 text-[13px]" onClick={onClose}>취소</Button>
        {plan
          ? <Button type="button" className="h-9 text-[13px] gap-1 bg-[#D60051] hover:bg-[#A3003D] text-white" disabled={!ready || !!busy} onClick={run}>{busy === 'run' && <Spin />} {ready}대 되돌리기</Button>
          : <Button type="button" className="h-9 text-[13px] gap-1 bg-[#2F3941] hover:bg-[#1C2126] text-white" disabled={!trcns.length || !!busy} onClick={check}>{busy === 'plan' && <Spin />} 확인하기</Button>}
      </>}>
      <p className="text-[12px] text-[#5A666F]">배송·전달로 처리돼 목록에서 사라졌지만 실제로는 기사가 가지고 있는 단말기를 다시 넣습니다. 기사 앱에서 서명한 테스트 기록도 됩니다.</p>
      <label className="block space-y-1">
        <span className="text-[12px] text-[#5A666F]">단말기 번호 (여러 개는 줄바꿈이나 쉼표로)</span>
        <textarea autoFocus value={nums} onChange={e => { setNums(e.target.value); setPlan(null) }} rows={4}
          className="w-full rounded-md border border-[#E3E1DE] bg-white px-2 py-1.5 font-mono text-[13px]" />
      </label>
      {plan && (
        <ul className="space-y-1.5 max-h-60 overflow-y-auto">
          {plan.map(p => (
            <li key={p.trcn_id} className="flex gap-1.5">
              {p.ok ? <Check size={15} className="mt-0.5 shrink-0 text-[#0C7A57]" /> : <X size={15} className="mt-0.5 shrink-0 text-[#8A949C]" />}
              <span>
                <span className="font-mono">{p.trcn_id}</span>{' '}
                {p.ok
                  ? <><b>{label(p.out.driver_name ?? '')}</b> 보유로 돌아옵니다. <span className="text-[#5A666F]">취소되는 기록: {p.dels.map(d => `${d.dealer_name ?? '보유 목록에서 뺀 기록'} ${d.delivery_date}${d.handover_id ? ' (기사 앱 서명)' : ''}`).join(', ')}</span></>
                  : <span className="text-[#8A949C]">되돌릴 수 없음: {p.why}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {err && <div role="alert" className="text-[12px] font-semibold text-[#D60051]">{err}</div>}
    </Modal>
  )
}

// ── 소모품 수량 고치기 ─────────────────────────────────────────────────────────
export function MaterialsDialog({ drivers, mats, initialDriver, label, onClose, onDone }: {
  drivers: Driver[]; mats: MatRow[]; initialDriver: string | null; label: Label; onClose: () => void; onDone: (msg: string) => void
}) {
  const [driverId, setDriverId] = useState(drivers.find(d => d.name === initialDriver)?.id ?? '')
  const [vals, setVals] = useState<Record<string, string>>({})   // 품목 → 바꿀 수량 (고친 것만)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const items = [...new Set(mats.map(m => m.item_name))].sort((a, b) => a.localeCompare(b, 'ko'))
  const cur = (item: string) => mats.filter(m => m.driver_id === driverId && m.item_name === item).reduce((s, m) => s + m.qty, 0)
  const changed = items.filter(i => vals[i] !== undefined && vals[i] !== '' && Number(vals[i]) !== cur(i))

  async function save() {
    setBusy(true); setErr('')
    const done: string[] = []
    try {
      for (const i of changed) { const d = await post({ action: 'materials', driver_id: driverId, item_name: i, qty: Number(vals[i]), reason }); done.push(`${i} ${d.before}→${d.after}`) }
      onDone(`소모품 수량을 고쳤습니다: ${done.join(', ')}`)
    } catch (e) { setErr(`${done.length ? `${done.join(', ')} 까지 저장됨. ` : ''}${errText(e)}`); setBusy(false) }
  }

  return (
    <Modal title="소모품 수량 고치기" icon={<Package size={15} />} onClose={onClose}
      footer={<>
        <Button type="button" variant="outline" className="h-9 text-[13px]" onClick={onClose}>취소</Button>
        <Button type="button" className="h-9 text-[13px] gap-1 bg-[#D60051] hover:bg-[#A3003D] text-white" disabled={!changed.length || !reason.trim() || busy} onClick={save}>
          {busy && <Spin />} {changed.length ? `${changed.length}개 품목 저장` : '저장'}
        </Button>
      </>}>
      <label className="block space-y-1">
        <span className="text-[12px] text-[#5A666F]">기사</span>
        <select className={selCls} value={driverId} onChange={e => { setDriverId(e.target.value); setVals({}) }}>
          <option value="">기사 고르기</option>
          {drivers.map(d => <option key={d.id} value={d.id}>{label(d.name)}</option>)}
        </select>
      </label>
      {driverId && (items.length ? (
        <table className="w-full">
          <thead className="text-[12px] text-[#5A666F]"><tr><th className="text-left font-semibold py-1">품목</th><th className="text-right font-semibold py-1">지금</th><th className="text-right font-semibold py-1 w-28">맞출 수량</th></tr></thead>
          <tbody>
            {items.map(i => (
              <tr key={i} className={`border-t border-[#F1F1F0] ${changed.includes(i) ? 'bg-[#FDF5F8]' : ''}`}>
                <td className="py-1.5">{i}</td>
                <td className="py-1.5 text-right tabular-nums text-[#5A666F]">{cur(i)}개</td>
                <td className="py-1.5 pl-2"><Input type="number" min={0} inputMode="numeric" aria-label={`${i} 맞출 수량`} value={vals[i] ?? String(cur(i))}
                  onChange={e => setVals(v => ({ ...v, [i]: e.target.value }))} className="h-8 text-right text-[13px]" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="text-[12px] text-[#8A949C]">배정된 소모품 품목이 아직 없습니다.</p>)}
      <label className="block space-y-1">
        <span className="text-[12px] text-[#5A666F]">고친 사유</span>
        <Input value={reason} onChange={e => setReason(e.target.value)} placeholder="예: 실사 결과, 테스트 기록 정리" className="h-9 text-[13px]" />
      </label>
      <p className="text-[12px] text-[#8A949C]">기사가 들고 있는 수량만 고칩니다. 창고 재고는 바뀌지 않습니다.</p>
      {err && <div role="alert" className="text-[12px] font-semibold text-[#D60051]">{err}</div>}
    </Modal>
  )
}
