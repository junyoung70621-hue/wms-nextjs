'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'

type CenterItem = { id: number; item_name: string; quantity: number; available: number; mine: number }
type VehicleItem = { id: number; item_name: string; quantity: number }
type Staff = { id: number; name: string }

export default function FieldClient({ token, kind, center, title }: {
  token: string; kind: 'center' | 'staff'; center: string; title: string
}) {
  const staffKey = `wms-field-staff:${center}` // 센터 QR: 이 기기에서 고른 직원 기억
  const [staffId, setStaffId] = useState<number | null>(null)
  const [staff, setStaff] = useState<Staff[]>([])
  const [items, setItems] = useState<(CenterItem | VehicleItem)[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState('')

  const load = useCallback(async (sid: number | null) => {
    try {
      const res = await fetch(`/api/field/${token}${kind === 'center' && sid ? `?staff=${sid}` : ''}`)
      const d = await res.json()
      if (!res.ok) { setMsg(d.error || '불러오기 실패'); setState('error'); return }
      setItems(d.items)
      if (kind === 'center') {
        setStaff(d.staff)
        if (sid && !d.staff.some((s: Staff) => s.id === sid)) { setStaffId(null); localStorage.removeItem(staffKey) }
      }
      setState('ready')
    } catch { setMsg('불러오기 실패 — 신호가 약하면 잠시 후 새로고침해 주세요'); setState('error') }
  }, [token, kind, staffKey])

  useEffect(() => {
    const saved = kind === 'center' ? Number(localStorage.getItem(staffKey)) || null : null
    setStaffId(saved)
    load(saved)
  }, [kind, staffKey, load])

  const pick = (id: number | null) => {
    setStaffId(id)
    if (id) localStorage.setItem(staffKey, String(id)); else localStorage.removeItem(staffKey)
    load(id)
  }

  const me = staff.find(s => s.id === staffId)
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return items
      .filter(i => kind === 'staff' || i.quantity > 0 || (i as CenterItem).mine > 0) // 센터: 재고 있거나 내 차량에 있는 것만
      .filter(i => !s || i.item_name.toLowerCase().includes(s))
  }, [items, q, kind])

  return (
    <main className="min-h-dvh bg-[#F6F6F7]">
      <header className="sticky top-0 z-10 bg-white border-b border-[#E3E1DE] px-4 py-3">
        <div className="text-[11px] text-[#8A949C]">{kind === 'center' ? '센터 창고 — 차량으로 가져가기 · 반납' : '내 차량 — A/S 사용 차감'}</div>
        <h1 className="text-[20px] font-extrabold text-[#111111] leading-tight">{title}</h1>
        {kind === 'center' && me && (
          <div className="mt-1 flex items-center gap-2 text-[12px] text-[#5A666F]">
            작업자 <b className="text-[#111111]">{me.name}</b>
            <button onClick={() => pick(null)} className="underline underline-offset-2">변경</button>
          </div>
        )}
        {state === 'ready' && (kind === 'staff' || me) && items.length > 6 && (
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="자재명 검색"
            className="mt-2 w-full h-10 px-3 text-[14px] rounded-lg border border-[#D9D9D9] outline-none focus:border-[#111111]" />
        )}
      </header>

      <div className="p-4 space-y-3 max-w-[520px] mx-auto">
        {state === 'loading' && <p className="text-[13px] text-[#8A949C] py-8 text-center">불러오는 중…</p>}
        {state === 'error' && <p className="text-[13px] text-[#D60051] py-8 text-center">{msg}</p>}

        {state === 'ready' && kind === 'center' && !me && (
          <div className="bg-white rounded-xl border border-[#E3E1DE] p-4">
            <div className="text-[14px] font-bold text-[#111111] mb-1">누가 가져가나요?</div>
            <p className="text-[12px] text-[#8A949C] mb-3">이 기기에서는 다음부터 자동으로 지정됩니다.</p>
            {staff.length === 0
              ? <p className="text-[13px] text-[#8A949C]">등록된 현장직원이 없습니다. 센터장에게 문의해 주세요.</p>
              : (
                <div className="grid grid-cols-2 gap-2">
                  {staff.map(s => (
                    <button key={s.id} onClick={() => pick(s.id)}
                      className="h-12 rounded-lg border border-[#E3E1DE] text-[15px] font-semibold text-[#111111] active:bg-[#FCEEF3]">
                      {s.name}
                    </button>
                  ))}
                </div>
              )}
          </div>
        )}

        {state === 'ready' && (kind === 'staff' || me) && (
          shown.length === 0
            ? <p className="text-[13px] text-[#8A949C] py-8 text-center">
                {kind === 'staff' ? '차량에 실린 자재가 없습니다. 센터 창고 QR로 먼저 가져가세요.'
                  : q ? '검색 결과가 없습니다.' : `${center} 창고에 재고가 없습니다.`}
              </p>
            : shown.map(it => (
                <ItemCard key={it.id} token={token} kind={kind} staffId={staffId} item={it} onChanged={() => load(staffId)} />
              ))
        )}
      </div>
    </main>
  )
}

function ItemCard({ token, kind, staffId, item, onChanged }: {
  token: string; kind: 'center' | 'staff'; staffId: number | null; item: CenterItem | VehicleItem; onChanged: () => void
}) {
  const [n, setN] = useState('1')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const c = kind === 'center' ? (item as CenterItem) : null

  async function act(action: 'load' | 'return' | 'use') {
    const qty = Number(n)
    if (!Number.isInteger(qty) || qty < 1) { setMsg('수량을 입력해 주세요'); return }
    const max = action === 'load' ? c!.available : action === 'return' ? c!.mine : item.quantity
    if (qty > max) { setMsg(`최대 ${max}개`); return }
    setBusy(true); setMsg('')
    try {
      const res = await fetch(`/api/field/${token}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, item_id: item.id, quantity: qty, staff_id: staffId }),
      })
      const d = await res.json()
      if (!res.ok) { setMsg(d.error || '처리 실패'); return }
      setMsg(`${{ load: '가져가기', return: '반납', use: '사용' }[action]} ${qty}개 완료`); setN('1'); onChanged()
    } catch { setMsg('처리 실패') } finally { setBusy(false) }
  }

  return (
    <div className="bg-white rounded-xl border border-[#E3E1DE] p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="text-[15px] font-bold text-[#111111] leading-snug">{item.item_name}</div>
        {c ? (
          <div className="text-right flex-shrink-0 leading-tight">
            <div className="text-[12px] text-[#5A666F]">창고 가용 <b className="text-[16px] text-[#111111]">{c.available}</b></div>
            <div className="text-[12px] text-[#5A666F]">내 차량 <b className="text-[16px] text-[#D60051]">{c.mine}</b></div>
          </div>
        ) : (
          <div className="text-[22px] font-extrabold leading-none flex-shrink-0 text-[#111111]">
            {item.quantity}<span className="text-[13px] font-semibold text-[#5A666F] ml-0.5">개</span>
          </div>
        )}
      </div>
      <div className="mt-3 flex gap-2">
        <input type="number" inputMode="numeric" min={1} value={n} onChange={e => setN(e.target.value)}
          aria-label="수량" className="w-20 h-12 text-center text-[18px] rounded-lg border border-[#D9D9D9] outline-none focus:border-[#111111]" />
        {c ? (
          <>
            <button onClick={() => act('load')} disabled={busy || c.available < 1}
              className="flex-1 h-12 rounded-lg bg-[#D60051] text-white text-[15px] font-bold disabled:opacity-40">가져가기 +</button>
            <button onClick={() => act('return')} disabled={busy || c.mine < 1}
              className="flex-1 h-12 rounded-lg border border-[#111111] text-[#111111] text-[15px] font-bold disabled:opacity-40">반납 −</button>
          </>
        ) : (
          <button onClick={() => act('use')} disabled={busy || item.quantity < 1}
            className="flex-1 h-12 rounded-lg bg-[#D60051] text-white text-[15px] font-bold disabled:opacity-40">A/S 사용 −</button>
        )}
      </div>
      {msg && <p className={`mt-2 text-[12px] ${msg.endsWith('완료') ? 'text-[#2F3941]' : 'text-[#D60051]'}`}>{msg}</p>}
    </div>
  )
}
