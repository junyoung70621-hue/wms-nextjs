'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'

type CenterItem = { id: number; item_name: string; quantity: number; available: number; mine: number }
type VehicleItem = { id: number; item_name: string; quantity: number }
type Staff = { id: number; name: string }
type Pending = { id: number; item_name: string | null; quantity: number; peer: string }
type Mode = 'load' | 'return'

const post = async (token: string, body: object) => {
  const res = await fetch(`/api/field/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const d = await res.json().catch(() => ({}))
  return res.ok ? null : (d.error as string) || '처리 실패'
}

export default function FieldClient({ token, kind, center, title }: {
  token: string; kind: 'center' | 'staff'; center: string; title: string
}) {
  const staffKey = `wms-field-staff:${center}` // 센터 QR: 이 기기에서 고른 직원 기억
  const [staffId, setStaffId] = useState<number | null>(null)
  const [mode, setMode] = useState<Mode | null>(null) // 센터 QR: 찍을 때마다 가져가기/반납 선택
  const [staff, setStaff] = useState<Staff[]>([])
  const [peers, setPeers] = useState<Staff[]>([])
  const [incoming, setIncoming] = useState<Pending[]>([])
  const [outgoing, setOutgoing] = useState<Pending[]>([])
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
      } else {
        setPeers(d.peers ?? []); setIncoming(d.incoming ?? []); setOutgoing(d.outgoing ?? [])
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
    setStaffId(id); setMode(null)
    if (id) localStorage.setItem(staffKey, String(id)); else localStorage.removeItem(staffKey)
    load(id)
  }

  const me = staff.find(s => s.id === staffId)
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return items
      .filter(i => kind === 'staff' || (mode === 'load' ? (i as CenterItem).available > 0 : (i as CenterItem).mine > 0))
      .filter(i => !s || i.item_name.toLowerCase().includes(s))
  }, [items, q, kind, mode])
  const listing = state === 'ready' && (kind === 'staff' || (me && mode))

  return (
    <main className="min-h-dvh bg-[#F6F6F7]">
      <header className="sticky top-0 z-10 bg-white border-b border-[#E3E1DE] px-4 py-3">
        <div className="text-[11px] text-[#8A949C]">
          {kind === 'staff' ? '내 차량 — A/S 사용 · 넘기기' : mode === 'load' ? '창고 → 내 차량 가져가기' : mode === 'return' ? '내 차량 → 창고 반납' : '센터 창고'}
        </div>
        <h1 className="text-[20px] font-extrabold text-[#111111] leading-tight">{title}</h1>
        {kind === 'center' && me && (
          <div className="mt-1 flex items-center gap-2 text-[12px] text-[#5A666F]">
            작업자 <b className="text-[#111111]">{me.name}</b>
            <button onClick={() => pick(null)} className="underline underline-offset-2">변경</button>
            {mode && <>
              <span className="text-[#D9D9D9]">|</span>
              <b className={mode === 'load' ? 'text-[#D60051]' : 'text-[#111111]'}>{mode === 'load' ? '가져가기' : '반납'}</b>
              <button onClick={() => { setMode(null); setQ('') }} className="underline underline-offset-2">바꾸기</button>
            </>}
          </div>
        )}
        {listing && items.length > 6 && (
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="자재명 검색"
            className="mt-2 w-full h-10 px-3 text-[14px] rounded-lg border border-[#D9D9D9] outline-none focus:border-[#111111]" />
        )}
      </header>

      <div className="p-4 space-y-3 max-w-[520px] mx-auto">
        {state === 'loading' && <p className="text-[13px] text-[#8A949C] py-8 text-center">불러오는 중…</p>}
        {state === 'error' && <p className="text-[13px] text-[#D60051] py-8 text-center">{msg}</p>}

        {state === 'ready' && kind === 'center' && !me && (
          <div className="bg-white rounded-xl border border-[#E3E1DE] p-4">
            <div className="text-[14px] font-bold text-[#111111] mb-1">누구인가요?</div>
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

        {/* 센터 QR: 찍을 때마다 가져가기 / 반납 확인 */}
        {state === 'ready' && kind === 'center' && me && !mode && (
          <div className="space-y-3 pt-2">
            <p className="text-[15px] font-bold text-[#111111] text-center">무엇을 하시나요?</p>
            <button onClick={() => setMode('load')}
              className="w-full rounded-xl bg-[#D60051] text-white py-6 active:opacity-90">
              <div className="text-[22px] font-extrabold">가져가기</div>
              <div className="text-[13px] opacity-90 mt-0.5">창고 자재 → 내 차량</div>
            </button>
            <button onClick={() => setMode('return')}
              className="w-full rounded-xl bg-white border-2 border-[#111111] text-[#111111] py-6 active:bg-[#F1F1F0]">
              <div className="text-[22px] font-extrabold">반납</div>
              <div className="text-[13px] text-[#5A666F] mt-0.5">내 차량 자재 → 창고</div>
            </button>
          </div>
        )}

        {/* 차량 QR: 넘기기 대기 */}
        {state === 'ready' && kind === 'staff' && incoming.map(t => (
          <PendingCard key={t.id} token={token} t={t} incoming onDone={() => load(null)} />
        ))}
        {state === 'ready' && kind === 'staff' && outgoing.map(t => (
          <PendingCard key={t.id} token={token} t={t} onDone={() => load(null)} />
        ))}

        {listing && (
          shown.length === 0
            ? <p className="text-[13px] text-[#8A949C] py-8 text-center">
                {q ? '검색 결과가 없습니다.'
                  : kind === 'staff' ? '차량에 실린 자재가 없습니다. 센터 창고 QR로 먼저 가져가세요.'
                  : mode === 'load' ? `${center} 창고에 가져갈 수 있는 재고가 없습니다.` : '내 차량에 반납할 자재가 없습니다.'}
              </p>
            : shown.map(it => (
                <ItemCard key={it.id} token={token} mode={kind === 'staff' ? 'use' : mode!} staffId={staffId} peers={peers} item={it} onChanged={() => load(staffId)} />
              ))
        )}
      </div>
    </main>
  )
}

function PendingCard({ token, t, incoming, onDone }: { token: string; t: Pending; incoming?: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  async function act(action: 'approve' | 'reject' | 'cancel') {
    setBusy(true); setMsg('')
    const err = await post(token, { action, transfer_id: t.id }).catch(() => '처리 실패')
    setBusy(false)
    if (err) { setMsg(err); return }
    onDone()
  }
  return (
    <div className={`rounded-xl border p-4 ${incoming ? 'bg-[#FCEEF3] border-[#D60051]' : 'bg-white border-dashed border-[#9AA3AA]'}`}>
      <div className="text-[12px] font-semibold text-[#5A666F]">{incoming ? `${t.peer} 님이 넘겨주려 합니다` : `${t.peer} 님 승인 대기 중`}</div>
      <div className="text-[15px] font-bold text-[#111111] mt-0.5">{t.item_name} <span className="text-[#D60051]">{t.quantity}개</span></div>
      <div className="mt-3 flex gap-2">
        {incoming ? <>
          <button onClick={() => act('approve')} disabled={busy} className="flex-1 h-11 rounded-lg bg-[#D60051] text-white text-[14px] font-bold disabled:opacity-40">받기 승인</button>
          <button onClick={() => act('reject')} disabled={busy} className="flex-1 h-11 rounded-lg border border-[#111111] text-[14px] font-bold disabled:opacity-40">거절</button>
        </> : (
          <button onClick={() => act('cancel')} disabled={busy} className="flex-1 h-10 rounded-lg border border-[#D9D9D9] text-[13px] font-bold text-[#2F3941] disabled:opacity-40">요청 취소</button>
        )}
      </div>
      {msg && <p className="mt-2 text-[12px] text-[#D60051]">{msg}</p>}
    </div>
  )
}

function ItemCard({ token, mode, staffId, peers, item, onChanged }: {
  token: string; mode: Mode | 'use'; staffId: number | null; peers: Staff[]; item: CenterItem | VehicleItem; onChanged: () => void
}) {
  const [n, setN] = useState('1')
  const [giving, setGiving] = useState(false)
  const [toId, setToId] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const c = mode !== 'use' ? (item as CenterItem) : null

  async function act(action: Mode | 'use' | 'give') {
    const qty = Number(n)
    if (!Number.isInteger(qty) || qty < 1) { setMsg('수량을 입력해 주세요'); return }
    const max = action === 'load' ? c!.available : action === 'return' ? c!.mine : item.quantity
    if (qty > max) { setMsg(`최대 ${max}개`); return }
    const to = peers.find(p => p.id === Number(toId))
    if (action === 'give' && !to) { setMsg('넘겨줄 직원을 고르세요'); return }
    setBusy(true); setMsg('')
    const err = await post(token, { action, item_id: item.id, quantity: qty, staff_id: staffId, to_staff_id: to?.id }).catch(() => '처리 실패')
    setBusy(false)
    if (err) { setMsg(err); return }
    setMsg(action === 'give' ? `${to!.name} 님에게 넘기기 요청 완료` : `${{ load: '가져가기', return: '반납', use: '사용' }[action]} ${qty}개 완료`)
    setN('1'); setGiving(false); onChanged()
  }

  const main = mode === 'load'
    ? { label: '가져가기 +', cls: 'bg-[#D60051] text-white', off: c!.available < 1 }
    : mode === 'return'
      ? { label: '반납 −', cls: 'bg-[#111111] text-white', off: c!.mine < 1 }
      : { label: 'A/S 사용 −', cls: 'bg-[#D60051] text-white', off: item.quantity < 1 }

  return (
    <div className="bg-white rounded-xl border border-[#E3E1DE] p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="text-[15px] font-bold text-[#111111] leading-snug">{item.item_name}</div>
        {c ? (
          <div className="text-right flex-shrink-0 leading-tight">
            {mode === 'load' && <div className="text-[12px] text-[#5A666F]">창고 가용 <b className="text-[16px] text-[#111111]">{c.available}</b></div>}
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
        <button onClick={() => act(mode)} disabled={busy || main.off}
          className={`flex-1 h-12 rounded-lg text-[15px] font-bold disabled:opacity-40 ${main.cls}`}>{main.label}</button>
      </div>
      {mode === 'use' && peers.length > 0 && (
        giving ? (
          <div className="mt-2 flex gap-2">
            <select value={toId} onChange={e => setToId(e.target.value)} aria-label="받는 직원"
              className="flex-1 h-10 px-2 text-[14px] rounded-lg border border-[#D9D9D9] bg-white">
              <option value="">받는 직원 선택</option>
              {peers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <button onClick={() => act('give')} disabled={busy || !toId}
              className="h-10 px-3 rounded-lg bg-[#111111] text-white text-[13px] font-bold disabled:opacity-40">요청</button>
            <button onClick={() => setGiving(false)} className="h-10 px-2 text-[13px] text-[#5A666F]">취소</button>
          </div>
        ) : (
          <button onClick={() => setGiving(true)} disabled={busy}
            className="mt-2 w-full h-10 rounded-lg border border-[#D9D9D9] text-[13px] font-bold text-[#2F3941]">다른 직원에게 넘기기</button>
        )
      )}
      {msg && <p className={`mt-2 text-[12px] ${msg.endsWith('완료') ? 'text-[#2F3941]' : 'text-[#D60051]'}`}>{msg}</p>}
    </div>
  )
}
