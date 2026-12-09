'use client'

import { useCallback, useEffect, useState } from 'react'
import { boxLabel } from '@/lib/boxQr'

type Item = { id: number; item_name: string; quantity: number; category_mid: string | null; erp_code: string | null; note: string | null }
type Staff = { id: string; name: string }

const USER_KEY = 'wms-qr-user' // 이 기기에서 고른 작업자 — 다음 PIN 입력 때 자동 지정

export default function BoxClient({ rack, shelf, box }: { rack: string; shelf: string | null; box: string }) {
  const [state, setState] = useState<'loading' | 'pin' | 'ready' | 'error'>('loading')
  const [items, setItems] = useState<Item[]>([])
  const [actor, setActor] = useState('')
  const [viaLogin, setViaLogin] = useState(false) // 로그인 작업자는 PIN '변경' 무의미 → 숨김
  const [needPin, setNeedPin] = useState(true)
  const [msg, setMsg] = useState('')

  const qs = new URLSearchParams({ rack, ...(shelf ? { shelf } : {}), box }).toString()

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/box?${qs}`)
      const d = await res.json()
      if (res.status === 401) { setNeedPin(d.pin !== false); setState('pin'); return }
      if (!res.ok) { setMsg(d.error || '불러오기 실패'); setState('error'); return }
      setItems(d.items); setActor(d.actor); setViaLogin(d.viaLogin); setState('ready')
    } catch { setMsg('불러오기 실패 — 신호가 약하면 잠시 후 새로고침해 주세요'); setState('error') }
  }, [qs])

  useEffect(() => { load() }, [load])

  async function changeUser() {
    await fetch('/api/box/unlock', { method: 'DELETE' })
    localStorage.removeItem(USER_KEY)
    setState('pin')
  }

  return (
    <main className="min-h-dvh bg-[#F6F6F7]">
      <header className="sticky top-0 z-10 bg-white border-b border-[#E3E1DE] px-4 py-3">
        <div className="text-[11px] text-[#8A949C]">자재센터 박스</div>
        <h1 className="text-[20px] font-extrabold text-[#111111] leading-tight">{boxLabel(rack, shelf, box)}</h1>
        {state === 'ready' && (
          <div className="mt-1 flex items-center gap-2 text-[12px] text-[#5A666F]">
            작업자 <b className="text-[#111111]">{actor}</b>
            {!viaLogin && <button onClick={changeUser} className="underline underline-offset-2">변경</button>}
          </div>
        )}
      </header>

      <div className="p-4 space-y-3 max-w-[520px] mx-auto">
        {state === 'loading' && <p className="text-[13px] text-[#8A949C] py-8 text-center">불러오는 중…</p>}
        {state === 'error' && <p className="text-[13px] text-[#D60051] py-8 text-center">{msg}</p>}
        {state === 'pin' && <PinForm needPin={needPin} onDone={load} />}
        {state === 'ready' && (
          items.length === 0
            ? <p className="text-[13px] text-[#8A949C] py-8 text-center">이 박스에 등록된 자재가 없습니다.</p>
            : items.map(it => <ItemCard key={it.id} item={it} onChanged={load} />)
        )}
      </div>
    </main>
  )
}

function PinForm({ needPin, onDone }: { needPin: boolean; onDone: () => void }) {
  const [pin, setPin] = useState('')
  const [staff, setStaff] = useState<Staff[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  // PIN 꺼짐: 비밀번호 칸 없이 바로 작업자 선택 (이 기기에서 골랐던 작업자면 자동)
  useEffect(() => {
    if (!needPin) submit('', localStorage.getItem(USER_KEY))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needPin])

  async function submit(p: string, userId: string | null) {
    setBusy(true); setMsg('')
    try {
      const res = await fetch('/api/box/unlock', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: p, userId }),
      })
      const d = await res.json()
      if (!res.ok) { setMsg(d.error || '확인 실패'); setPin(''); return }
      if (d.needUser) { setStaff(d.staff); return }
      if (userId) localStorage.setItem(USER_KEY, userId)
      onDone()
    } catch { setMsg('확인 실패') } finally { setBusy(false) }
  }

  // 작업자 선택 (처음 한 번 — 이후 이 기기에서 자동)
  if (staff) {
    return (
      <div className="bg-white rounded-xl border border-[#E3E1DE] p-4">
        <div className="text-[14px] font-bold text-[#111111] mb-1">작업자를 선택해 주세요</div>
        <p className="text-[12px] text-[#8A949C] mb-3">이 기기에서는 다음부터 자동으로 지정됩니다.</p>
        <div className="grid grid-cols-2 gap-2">
          {staff.map(s => (
            <button key={s.id} disabled={busy} onClick={() => submit(pin, s.id)}
              className="h-12 rounded-lg border border-[#E3E1DE] text-[15px] font-semibold text-[#111111] active:bg-[#FCEEF3] disabled:opacity-60">
              {s.name}
            </button>
          ))}
        </div>
        {msg && <p className="mt-2 text-[12px] text-[#D60051]">{msg}</p>}
      </div>
    )
  }

  if (!needPin) return <p className="text-[13px] text-[#8A949C] py-8 text-center">{msg || '불러오는 중…'}</p>

  return (
    <div className="bg-white rounded-xl border border-[#E3E1DE] p-5 text-center">
      <div className="text-[15px] font-bold text-[#111111]">비밀번호 4자리</div>
      <p className="text-[12px] text-[#8A949C] mt-1 mb-4">자재센터 직원 전용 · 12시간 유지</p>
      <input
        autoFocus type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={pin} disabled={busy}
        aria-label="비밀번호 4자리"
        onChange={e => {
          const v = e.target.value.replace(/\D/g, '').slice(0, 4)
          setPin(v)
          if (v.length === 4) submit(v, localStorage.getItem(USER_KEY))
        }}
        className="w-40 h-14 text-center text-[28px] tracking-[0.5em] rounded-lg border border-[#D9D9D9] focus:border-[#111111] outline-none"
      />
      {msg && <p className="mt-3 text-[13px] text-[#D60051]">{msg}</p>}
    </div>
  )
}

function ItemCard({ item, onChanged }: { item: Item; onChanged: () => void }) {
  const [n, setN] = useState('1')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const isTerminal = item.category_mid === '단말기'

  async function apply(sign: 1 | -1) {
    const q = Number(n)
    if (!Number.isInteger(q) || q < 1) { setMsg('수량을 입력해 주세요'); return }
    if (sign < 0 && q > item.quantity) { setMsg(`재고 부족 (현재 ${item.quantity}개)`); return }
    setBusy(true); setMsg('')
    try {
      const res = await fetch('/api/box', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, delta: sign * q }),
      })
      const d = await res.json()
      if (!res.ok) { setMsg(d.error || '변경 실패'); return }
      setMsg(`${sign < 0 ? '사용' : '입고'} ${q}개 반영 → ${d.quantity}개`); setN('1'); onChanged()
    } catch { setMsg('변경 실패') } finally { setBusy(false) }
  }

  return (
    <div className="bg-white rounded-xl border border-[#E3E1DE] p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[15px] font-bold text-[#111111] leading-snug">{item.item_name}</div>
          <div className="mt-0.5 text-[12px] text-[#5A666F]">
            분류 {item.category_mid || '-'} · ERP {item.erp_code || '-'}
          </div>
        </div>
        <div className="text-right flex-shrink-0">
          <div className="text-[11px] text-[#8A949C]">잔여수량</div>
          <div className={`text-[22px] font-extrabold leading-none ${item.quantity === 0 ? 'text-[#D60051]' : 'text-[#111111]'}`}>
            {item.quantity.toLocaleString()}<span className="text-[13px] font-semibold text-[#5A666F] ml-0.5">개</span>
          </div>
        </div>
      </div>
      {isTerminal ? (
        <p className="mt-2 text-[12px] text-[#8A949C]">단말기는 IH 단위로 관리합니다 — 로그인 후 자재창고 지도에서 변경</p>
      ) : (
        <div className="mt-3 flex gap-2">
          <input type="number" inputMode="numeric" min={1} value={n} onChange={e => setN(e.target.value)}
            aria-label="수량" className="w-20 h-12 text-center text-[18px] rounded-lg border border-[#D9D9D9] outline-none focus:border-[#111111]" />
          <button onClick={() => apply(-1)} disabled={busy || item.quantity < 1}
            className="flex-1 h-12 rounded-lg bg-[#D60051] text-white text-[15px] font-bold disabled:opacity-50">사용 −</button>
          <button onClick={() => apply(1)} disabled={busy}
            className="flex-1 h-12 rounded-lg border border-[#111111] text-[#111111] text-[15px] font-bold disabled:opacity-50">입고 +</button>
        </div>
      )}
      {msg && <p className={`mt-2 text-[12px] ${msg.includes('반영') ? 'text-[#2F3941]' : 'text-[#D60051]'}`}>{msg}</p>}
      <MarkEdit item={item} infoEditable={!isTerminal} onChanged={onChanged} />
    </div>
  )
}

const patchBox = async (body: object) => {
  const res = await fetch('/api/box', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const d = await res.json().catch(() => ({}))
  return res.ok ? null : (d.error as string) || '저장 실패'
}

// ★ 다시 뽑기: 품명·ERP·분류를 고치고(바로 WMS 반영) 메모와 함께 현황표 표시 → PC 인쇄 화면 ★ 버튼에서 모아 인쇄
// 위치(렉·선반·박스)는 바꿀 수 없음
// 단말기(infoEditable=false)는 품명 등은 못 바꾸고 표시·메모만
function MarkEdit({ item, infoEditable, onChanged }: { item: Item; infoEditable: boolean; onChanged: () => void }) {
  const marked = item.note !== null
  const init = () => ({ item_name: item.item_name, erp_code: item.erp_code ?? '', category_mid: item.category_mid ?? '', note: item.note ?? '' })
  const [open, setOpen] = useState(false)
  const [f, setF] = useState(init)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  async function save() {
    if (infoEditable && !f.item_name.trim()) { setMsg('품명을 입력해 주세요'); return }
    setBusy(true); setMsg('')
    try {
      const { note, ...info } = f
      const err = (infoEditable ? await patchBox({ id: item.id, info }) : null) ?? await patchBox({ id: item.id, mark: true, note })
      if (err) { setMsg(err); return }
      setOpen(false); onChanged()
    } catch { setMsg('저장 실패') } finally { setBusy(false) }
  }
  async function unmark() {
    setBusy(true); setMsg('')
    try {
      const err = await patchBox({ id: item.id, mark: false })
      if (err) setMsg(err); else onChanged()
    } catch { setMsg('저장 실패') } finally { setBusy(false) }
  }

  if (!open) {
    return (
      <div className="mt-3 pt-3 border-t border-[#F1F1F0]">
        {marked ? (
          <div className="rounded-lg bg-[#FCEEF3] px-3 py-2.5">
            <div className="text-[13px] font-bold text-[#D60051]">★ 현황표 다시 뽑기 표시됨</div>
            {item.note && <div className="mt-0.5 text-[13px] text-[#111111] whitespace-pre-wrap">{item.note}</div>}
            <div className="mt-2 flex gap-2">
              <button onClick={() => { setF(init()); setMsg(''); setOpen(true) }} disabled={busy}
                className="flex-1 h-10 rounded-lg border border-[#D60051] text-[13px] font-semibold text-[#D60051] bg-white">수정</button>
              <button onClick={unmark} disabled={busy}
                className="flex-1 h-10 rounded-lg border border-[#E3E1DE] text-[13px] text-[#2F3941] bg-white disabled:opacity-50">표시 해제</button>
            </div>
          </div>
        ) : (
          <button onClick={() => { setF(init()); setMsg(''); setOpen(true) }}
            className="w-full h-11 rounded-lg border border-[#D60051] text-[14px] font-bold text-[#D60051] active:bg-[#FCEEF3]">
            ☆ 현황표 다시 뽑기{infoEditable ? ' (품명·분류 바꾸기)' : ''}
          </button>
        )}
        {msg && <p className="mt-2 text-[12px] text-[#D60051]">{msg}</p>}
      </div>
    )
  }
  const field = (k: keyof typeof f, label: string) => (
    <label className="block">
      <span className="text-[12px] text-[#5A666F]">{label}</span>
      <input value={f[k]} maxLength={200} onChange={e => setF(v => ({ ...v, [k]: e.target.value }))} disabled={busy}
        className="mt-0.5 w-full h-11 px-3 text-[15px] rounded-lg border border-[#D9D9D9] outline-none focus:border-[#111111]" />
    </label>
  )
  return (
    <div className="mt-3 pt-3 border-t border-[#F1F1F0] space-y-2">
      <div className="text-[13px] font-bold text-[#D60051]">★ 현황표 다시 뽑기</div>
      {infoEditable && <>
        {field('item_name', '품명')}
        {field('category_mid', '분류')}
        {field('erp_code', 'ERP')}
      </>}
      <label className="block">
        <span className="text-[12px] text-[#5A666F]">메모 (선택 — 바꿀 내용·참고)</span>
        <textarea value={f.note} maxLength={200} rows={2} onChange={e => setF(v => ({ ...v, note: e.target.value }))} disabled={busy}
          className="mt-0.5 w-full px-3 py-2 text-[15px] rounded-lg border border-[#D9D9D9] outline-none focus:border-[#111111]" />
      </label>
      <p className="text-[12px] text-[#8A949C]">
        {infoEditable ? '저장하면 품명·분류·ERP가 바로 바뀌고, ' : '단말기는 품명 등을 여기서 바꿀 수 없어 메모만 남깁니다. '}
        PC 현황표 인쇄의 ★ 버튼에 모입니다. 박스 위치는 여기서 바꿀 수 없습니다.
      </p>
      {msg && <p className="text-[12px] text-[#D60051]">{msg}</p>}
      <div className="flex gap-2">
        <button onClick={() => setOpen(false)} disabled={busy}
          className="flex-1 h-11 rounded-lg border border-[#E3E1DE] text-[14px] text-[#2F3941]">취소</button>
        <button onClick={save} disabled={busy}
          className="flex-1 h-11 rounded-lg bg-[#D60051] text-white text-[14px] font-bold disabled:opacity-50">{busy ? '저장 중…' : '저장하고 ★ 표시'}</button>
      </div>
    </div>
  )
}
