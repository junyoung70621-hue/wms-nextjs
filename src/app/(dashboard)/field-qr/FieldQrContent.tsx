'use client'

import { Fragment, useCallback, useEffect, useState } from 'react'
import { Input } from '@/components/ui/input'

type Qr = { id: number; name: string | null; token: string; active: boolean }
type Staff = Qr & { vehicle: { item_id: number; item_name: string; quantity: number }[] }
type MatrixItem = { item_id: number; item_name: string; center_qty: number; held: number }
type Data = { centers: string[]; center: string; qrAdmin: boolean; centerQr: Qr; staff: Staff[]; items: MatrixItem[] }
type Log = { action: keyof typeof ACTION; item_name: string | null; quantity: number; created_at: string; peer_name?: string | null }

const ACTION = { load: '가져가기', return: '반납', use: 'A/S 사용', give: '넘김', receive: '받음' } as const
const th = 'px-3 py-2 text-left text-[11px] font-semibold text-[#5A666F] bg-[#F6F6F7] border-b border-[#E3E1DE] whitespace-nowrap'
const td = 'px-3 py-2 text-[12px] text-[#111111] border-b border-[#F1F1F0] whitespace-nowrap'
const btn = 'h-7 px-2.5 text-[11px] rounded-md border border-[#E3E1DE] text-[#2F3941] hover:bg-[#F1F1F0] disabled:opacity-50'

// 현장 차량 QR 관리 — /field-qr 와 재고 현황 '현장 차량' 탭에서 공용
export default function FieldQrContent() {
  const [d, setD] = useState<Data | null>(null)
  const [center, setCenter] = useState('')
  const [view, setView] = useState<'staff' | 'matrix'>('staff')
  const [name, setName] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<number | null>(null)      // 펼친 직원(이력)
  const [logs, setLogs] = useState<Log[] | null>(null)

  const load = useCallback(async (c: string) => {
    const res = await fetch(`/api/field-qr${c ? `?center=${encodeURIComponent(c)}` : ''}`)
    const j = await res.json()
    if (!res.ok) { setMsg(j.error || '불러오기 실패'); return }
    setD(j); setCenter(j.center); setMsg('')
  }, [])
  useEffect(() => { load('') }, [load])

  async function call(method: 'POST' | 'PATCH' | 'DELETE', body: object) {
    setBusy(true); setMsg('')
    try {
      const res = await fetch('/api/field-qr', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await res.json()
      if (!res.ok) { setMsg(j.error || '처리 실패'); return false }
      await load(center); return true
    } finally { setBusy(false) }
  }

  const addStaff = async () => { if (await call('POST', { center, name })) setName('') }
  const patch = (q: Qr, action: 'reissue' | 'deactivate' | 'activate', confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return
    call('PATCH', { id: q.id, action })
  }
  const rename = (s: Staff) => {
    const n = prompt('새 이름', s.name ?? '')?.trim()
    if (n && n !== s.name) call('PATCH', { id: s.id, action: 'rename', name: n })
  }
  const remove = (s: Staff) => {
    if (confirm(`${s.name} 직원을 삭제할까요? 차량 QR도 함께 없어집니다. (이력은 남음)`)) call('DELETE', { id: s.id })
  }
  async function toggleLog(id: number) {
    if (open === id) { setOpen(null); return }
    setOpen(id); setLogs(null)
    const res = await fetch(`/api/field-qr?log=${id}`)
    const j = await res.json()
    setLogs(res.ok ? j.logs : [])
  }

  if (!d) return <div className="text-[12px] text-[#8A949C] py-8 text-center">{msg || '불러오는 중...'}</div>

  const activeStaff = d.staff.filter(s => s.active)
  const cols = d.staff.filter(s => s.active || s.vehicle.length) // 현황표 열: 사용 중 + 중지됐지만 차량에 남은 직원
  const cs = d.qrAdmin ? 5 : 4 // 직원표 열 수 (센터원은 '관리' 열 없음)
  const qtyOf = (s: Staff, itemId: number) => s.vehicle.find(v => v.item_id === itemId)?.quantity ?? 0

  return (
    <div className="space-y-4 max-w-[1100px]">
      <div className="bg-white rounded-lg border border-[#E3E1DE] p-3 flex flex-wrap items-center gap-2">
        {d.centers.length > 1 && (
          <div className="flex flex-wrap gap-1">
            {d.centers.map(c => (
              <button key={c} onClick={() => { setOpen(null); load(c) }}
                className={`h-8 px-3 text-[12px] rounded-md border ${c === center ? 'border-[#D60051] bg-[#FCEEF3] text-[#D60051] font-semibold' : 'border-[#E3E1DE] text-[#2F3941] hover:bg-[#F1F1F0]'}`}>
                {c}
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto flex flex-wrap gap-1.5">
          <a href={`/f/${d.centerQr.token}`} target="_blank" rel="noopener"
            className="h-8 px-3 inline-flex items-center text-[12px] rounded-md border border-[#E3E1DE] text-[#2F3941] hover:bg-[#F1F1F0]">
            창고 QR 화면 열기
          </a>
          {d.qrAdmin && (<>
            <a href={`/field-labels?center=${encodeURIComponent(center)}&kind=center`} target="_blank" rel="noopener"
              className="h-8 px-3 inline-flex items-center text-[12px] rounded-md bg-[#D60051] text-white font-semibold hover:bg-[#A3003D]">
              창고 QR 인쇄 (A4 크게)
            </a>
            <a href={`/field-labels?center=${encodeURIComponent(center)}`} target="_blank" rel="noopener"
              className="h-8 px-3 inline-flex items-center text-[12px] rounded-md bg-[#111111] text-white font-semibold hover:bg-[#2F3941]">
              차량 QR 라벨 인쇄
            </a>
            <button disabled={busy} className={btn + ' h-8'}
              onClick={() => patch(d.centerQr, 'reissue', '창고 QR을 재발급하면 기존에 붙인 QR은 더 이상 쓸 수 없습니다. 계속할까요?')}>
              창고 QR 재발급
            </button>
          </>)}
        </div>
      </div>

      <p className="text-[12px] text-[#5A666F] leading-relaxed">
        <b>창고 QR</b>(센터당 1장): 현장직원이 찍고 이름을 골라 자재를 차량으로 <b>가져가기/반납</b> — 센터 재고 변동 없음.{' '}
        <b>차량 QR</b>(직원당 1장): A/S 후 <b>사용</b>하면 차량·센터 재고가 함께 줄고 사용내역에 남음.
        QR만 있으면 로그인 없이 쓰니 분실 시 <b>재발급</b>(옛 QR 무효).
      </p>
      {msg && <div className="text-[12px] text-[#D60051]">{msg}</div>}

      {/* 보기 전환: 직원별 / 자재별 현황표 */}
      <div className="flex items-end gap-4 border-b border-[#E3E1DE]">
        {([['staff', `직원별 (${activeStaff.length}명)`], ['matrix', `자재별 현황표 (${d.items.length}종)`]] as const).map(([k, label]) => (
          <button key={k} onClick={() => setView(k)}
            className={`pb-2 text-[13px] border-b-2 -mb-px ${view === k ? 'border-[#D60051] text-[#D60051] font-semibold' : 'border-transparent text-[#5A666F] hover:text-[#111111]'}`}>
            {label}
          </button>
        ))}
        {view === 'staff' && d.qrAdmin && (
          <form className="ml-auto mb-1.5 flex gap-1.5" onSubmit={e => { e.preventDefault(); addStaff() }}>
            <Input value={name} onChange={e => setName(e.target.value)} placeholder="직원 이름" className="h-8 w-32 text-[12px]" />
            <button disabled={busy || !name.trim()} className="h-8 px-3 text-[12px] rounded-md bg-[#111111] text-white disabled:opacity-50">직원 추가</button>
          </form>
        )}
      </div>

      {view === 'staff' ? (
        <div className="bg-white rounded-lg border border-[#E3E1DE] overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>이름</th><th className={th}>상태</th>
                <th className={th + ' text-right'}>차량 재고</th><th className={th}>차량에 실린 자재</th>
                {d.qrAdmin && <th className={th + ' text-right'}>관리</th>}
              </tr>
            </thead>
            <tbody>
              {d.staff.length === 0 && (
                <tr><td colSpan={cs} className={td + ' text-center text-[#8A949C] py-6'}>등록된 현장직원이 없습니다.{d.qrAdmin && ' 오른쪽 위에서 이름을 추가하세요.'}</td></tr>
              )}
              {d.staff.map(s => {
                const total = s.vehicle.reduce((a, v) => a + v.quantity, 0)
                return (
                  <Fragment key={s.id}>
                    <tr className={s.active ? '' : 'opacity-50'}>
                      <td className={td + ' font-semibold'}>
                        <button onClick={() => toggleLog(s.id)} className="hover:text-[#D60051]">
                          {open === s.id ? '▾' : '▸'} {s.name}
                        </button>
                      </td>
                      <td className={td}>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded ${s.active ? 'bg-[#E8F3EC] text-[#1F7A3D]' : 'bg-[#F1F1F0] text-[#5A666F]'}`}>
                          {s.active ? '사용 중' : '사용 중지'}
                        </span>
                      </td>
                      <td className={td + ' text-right font-bold'}>{total}</td>
                      <td className={td + ' whitespace-normal text-[11px] text-[#2F3941] min-w-[220px]'}>
                        {s.vehicle.length ? s.vehicle.map(v => `${v.item_name} ${v.quantity}`).join(' · ') : <span className="text-[#8A949C]">-</span>}
                      </td>
                      {d.qrAdmin && <td className={td + ' text-right'}>
                        <div className="inline-flex gap-1">
                          <button disabled={busy} className={btn} onClick={() => rename(s)}>이름 수정</button>
                          {s.active && <button disabled={busy} className={btn} onClick={() => patch(s, 'reissue', `${s.name} 차량 QR을 재발급할까요? 기존 QR은 쓸 수 없게 됩니다.`)}>재발급</button>}
                          <button disabled={busy} className={btn}
                            onClick={() => s.active ? patch(s, 'deactivate', `${s.name} 차량 QR을 사용 중지할까요?${total ? ` (차량에 ${total}개 남음 — 먼저 반납 권장)` : ''}`) : patch(s, 'activate')}>
                            {s.active ? '사용 중지' : '다시 사용'}
                          </button>
                          <button disabled={busy} className={btn + ' text-[#D60051]'} onClick={() => remove(s)}>삭제</button>
                        </div>
                      </td>}
                    </tr>
                    {open === s.id && (
                      <tr>
                        <td colSpan={cs} className="bg-[#FAFAFA] px-6 py-3 border-b border-[#E3E1DE]">
                          <div className="text-[11px] font-bold text-[#5A666F] mb-1.5">최근 이력 (50건)</div>
                          {!logs ? <div className="text-[11px] text-[#8A949C]">불러오는 중…</div>
                            : logs.length === 0 ? <div className="text-[11px] text-[#8A949C]">이력이 없습니다.</div>
                            : (
                              <table className="border-collapse">
                                <tbody>
                                  {logs.map((l, i) => (
                                    <tr key={i} className="text-[11px]">
                                      <td className="pr-4 py-0.5 text-[#8A949C] font-mono">{new Date(l.created_at).toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
                                      <td className={`pr-4 py-0.5 font-semibold ${l.action === 'use' ? 'text-[#D60051]' : l.action === 'load' ? 'text-[#111111]' : 'text-[#5A666F]'}`}>{ACTION[l.action]}</td>
                                      <td className="pr-4 py-0.5 text-[#111111]">{l.item_name}{l.peer_name && <span className="text-[#8A949C]"> ({l.action === 'give' ? '→' : '←'} {l.peer_name})</span>}</td>
                                      <td className="py-0.5 text-right font-semibold">{l.quantity}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-white rounded-lg border border-[#E3E1DE] overflow-x-auto">
          {d.items.length === 0 ? (
            <div className="px-4 py-6 text-[12px] text-[#8A949C] text-center">차량에 실린 자재가 없습니다.</div>
          ) : (
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={th + ' sticky left-0 z-[1]'}>자재명</th>
                  <th className={th + ' text-right'}>센터 재고</th>
                  <th className={th + ' text-right'}>차량 합계</th>
                  <th className={th + ' text-right'}>창고 가용</th>
                  {cols.map(s => <th key={s.id} className={th + ' text-right'}>{s.name}</th>)}
                </tr>
              </thead>
              <tbody>
                {d.items.map(it => (
                  <tr key={it.item_id}>
                    <td className={td + ' sticky left-0 bg-white font-medium'}>{it.item_name}</td>
                    <td className={td + ' text-right'}>{it.center_qty}</td>
                    <td className={td + ' text-right font-bold'}>{it.held}</td>
                    <td className={`${td} text-right ${it.center_qty - it.held < 0 ? 'text-[#D60051] font-bold' : ''}`}>{it.center_qty - it.held}</td>
                    {cols.map(s => {
                      const q = qtyOf(s, it.item_id)
                      return <td key={s.id} className={`${td} text-right ${q ? 'font-semibold' : 'text-[#C9CED3]'}`}>{q || '-'}</td>
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="px-3 py-2 text-[10px] text-[#8A949C]">센터 재고 = 창고 + 차량 전체. 창고 가용 = 센터 재고 − 차량 합계 (빨강이면 다른 경로로 센터 재고가 줄어 차량분보다 적음).</p>
        </div>
      )}
    </div>
  )
}
