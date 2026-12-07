'use client'

// 택시 → '기사·대리점' 탭 (쓰기 권한자만): 기사 / 소모품 배정·반납 / 대리점 / 코스
import { useState, useEffect, useCallback, useMemo } from 'react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { ChevronUp, ChevronDown, X } from 'lucide-react'

// 기사 앱 마지막 접속 → "오늘 08:12" / "어제 17:40" / "12/03 09:10 (4일 전)"
function seen(at?: string | null) {
  if (!at) return <span className="text-[#8A949C]">기록 없음</span>
  const kst = (t: number) => new Date(t + 9 * 3600_000).toISOString()
  const k = kst(Date.parse(at)), days = Math.round((Date.parse(kst(Date.now()).slice(0, 10)) - Date.parse(k.slice(0, 10))) / 86400_000)
  const hm = k.slice(11, 16)
  const text = days === 0 ? `오늘 ${hm}` : days === 1 ? `어제 ${hm}` : `${k.slice(5, 7)}/${k.slice(8, 10)} ${hm} (${days}일 전)`
  return <span className={days <= 1 ? 'text-[#0C7A57]' : days <= 3 ? 'text-[#2F3941]' : 'text-[#D60051]'}>{text}</span>
}
interface Driver { id: string; name: string; full_name: string; phone: string | null; has_pin: boolean; has_sig: boolean; locked: boolean; is_active: boolean; sort_order: number; last_seen_at?: string | null }
interface Dealer { id: string; name: string; aliases: string[]; region: string | null; address: string | null; office_phone: string | null; is_active: boolean }
interface CourseDealer { dealer_id: string; std_t600: number | null; std_t300: number | null; std_modem: number | null }
interface Course { id: string; driver_id: string; code: 'A' | 'B' | 'C'; label: string; dealers: CourseDealer[] }
interface Holding { driver_id: string; item_name: string; warehouse_id: number | null; qty: number }
interface Item { id: number; item_name: string; quantity: number; location: string }

async function api(url: string, method: string, body: unknown): Promise<string | null> {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const d = await r.json().catch(() => ({}))
  return r.ok ? null : (d.error ?? '실패')
}

const box = 'bg-white rounded-lg border border-[#E3E1DE] p-4 space-y-3'
const h = 'text-[13px] font-bold text-[#111111]'
const th = 'px-2 py-1.5 text-left font-semibold'
const td = 'px-2 py-1.5'
const sel = 'h-8 text-[12px] border border-[#E3E1DE] rounded px-2 bg-white'

export default function TaxiAdminTab() {
  const [drivers, setDrivers] = useState<Driver[]>([])
  const [dealers, setDealers] = useState<Dealer[]>([])
  const [courses, setCourses] = useState<Course[]>([])
  const [holdings, setHoldings] = useState<Holding[]>([])
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    const [a, b, c, d] = await Promise.all(['drivers', 'dealers', 'courses', 'materials'].map(p =>
      fetch(`/api/taxi/${p}`).then(r => r.json()).catch(() => ({ error: `${p} 응답 오류(서버 설정 확인)` }))))
    const e = a.error || b.error || c.error || d.error
    setErr(e ? `${e} — DB 마이그레이션(db_migrations/taxi_handover.sql) 실행 여부를 확인하세요.` : '')
    setDrivers(a.data ?? []); setDealers(b.data ?? []); setCourses(c.data ?? []); setHoldings(d.holdings ?? [])
  }, [])
  useEffect(() => { load() }, [load])

  return (
    <div className="space-y-4">
      {err && <div className="text-[12px] text-[#D60051] bg-[#FDECF2] rounded p-2">{err}</div>}
      <DriversSection drivers={drivers} onChanged={load} />
      <MaterialsSection drivers={drivers} holdings={holdings} onChanged={load} />
      <CoursesSection drivers={drivers} dealers={dealers} courses={courses} onChanged={load} />
      <DealersSection dealers={dealers} onChanged={load} />
    </div>
  )
}

// ── 기사 ──────────────────────────────────────────────────────────────────────
function DriversSection({ drivers, onChanged }: { drivers: Driver[]; onChanged: () => void }) {
  const [msg, setMsg] = useState('')
  const [pin, setPin] = useState<Record<string, string>>({})
  const [edit, setEdit] = useState<Record<string, { full_name: string; phone: string }>>({})
  const [nw, setNw] = useState({ name: '', full_name: '', phone: '' })

  async function run(p: Promise<string | null>, ok: string) { const e = await p; setMsg(e ?? ok); if (!e) onChanged() }

  return (
    <div className={box}>
      <div className={h}>기사 <span className="text-[11px] font-normal text-[#8A949C]">— 호칭(조기사·김기사)이 출고 엑셀의 담당기사 값. PIN 4자리를 정해야 기사 앱 로그인 가능</span></div>
      <div className="overflow-x-auto rounded border border-[#E3E1DE]">
        <table className="w-full text-[12px]">
          <thead className="bg-[#F6F6F7] text-[#5A666F]"><tr>
            <th className={th}>호칭</th><th className={th}>실명</th><th className={th}>전화</th>
            <th className={th}>PIN</th><th className={th}>본인서명</th><th className={th}>앱 마지막 접속</th><th className={th}>사용</th><th className={th}></th>
          </tr></thead>
          <tbody>
            {drivers.map(d => {
              const e = edit[d.id]
              return (
                <tr key={d.id} className="border-t border-[#F1F1F0]">
                  <td className={`${td} font-bold`}>{d.name}</td>
                  <td className={td}>{e ? <Input className="h-7 text-[12px] w-24" value={e.full_name} onChange={x => setEdit({ ...edit, [d.id]: { ...e, full_name: x.target.value } })} /> : d.full_name}</td>
                  <td className={td}>{e ? <Input className="h-7 text-[12px] w-32" value={e.phone} onChange={x => setEdit({ ...edit, [d.id]: { ...e, phone: x.target.value } })} /> : d.phone}</td>
                  <td className={td}>
                    <div className="flex items-center gap-1">
                      <span className={d.has_pin ? 'text-[#0C7A57]' : 'text-[#D60051]'}>{d.has_pin ? '설정됨' : '없음'}</span>
                      {d.locked && <Button type="button" variant="outline" className="h-6 text-[11px] px-1.5" onClick={() => run(api('/api/taxi/drivers', 'PATCH', { id: d.id, unlock: true }), '잠금 해제됨')}>잠금해제</Button>}
                      <Input className="h-7 text-[12px] w-16" inputMode="numeric" maxLength={4} placeholder="4자리" value={pin[d.id] ?? ''} onChange={x => setPin({ ...pin, [d.id]: x.target.value.replace(/\D/g, '') })} />
                      <Button type="button" variant="outline" className="h-7 text-[11px] px-2" disabled={(pin[d.id] ?? '').length !== 4}
                        onClick={async () => { await run(api('/api/taxi/drivers', 'PATCH', { id: d.id, pin: pin[d.id] }), `${d.name} PIN 설정 완료`); setPin({ ...pin, [d.id]: '' }) }}>PIN 설정</Button>
                    </div>
                  </td>
                  <td className={td}>
                    {d.has_sig ? (
                      <div className="flex items-center gap-1">
                        <span className="text-[#0C7A57]">등록</span>
                        <Button type="button" variant="outline" className="h-6 text-[11px] px-1.5"
                          onClick={() => { if (confirm(`${d.full_name || d.name} 기사의 본인서명을 지울까요?
기사 앱을 다시 열면 서명을 새로 등록해야 합니다.`)) run(api('/api/taxi/drivers', 'PATCH', { id: d.id, clear_sig: true }), `${d.full_name || d.name} 서명 초기화됨`) }}>초기화</Button>
                      </div>
                    ) : '—'}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{seen(d.last_seen_at)}</td>
                  <td className={td}><input type="checkbox" checked={d.is_active} onChange={x => run(api('/api/taxi/drivers', 'PATCH', { id: d.id, is_active: x.target.checked }), '저장됨')} /></td>
                  <td className={td}>
                    {e ? (
                      <div className="flex gap-1">
                        <Button type="button" className="h-7 text-[11px] px-2" onClick={async () => { await run(api('/api/taxi/drivers', 'PATCH', { id: d.id, ...e }), '저장됨'); const n = { ...edit }; delete n[d.id]; setEdit(n) }}>저장</Button>
                        <Button type="button" variant="outline" className="h-7 text-[11px] px-2" onClick={() => { const n = { ...edit }; delete n[d.id]; setEdit(n) }}>취소</Button>
                      </div>
                    ) : <Button type="button" variant="outline" className="h-7 text-[11px] px-2" onClick={() => setEdit({ ...edit, [d.id]: { full_name: d.full_name, phone: d.phone ?? '' } })}>수정</Button>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <Input className="h-8 text-[12px] w-28" placeholder="호칭 (예: 박기사)" value={nw.name} onChange={x => setNw({ ...nw, name: x.target.value })} />
        <Input className="h-8 text-[12px] w-28" placeholder="실명" value={nw.full_name} onChange={x => setNw({ ...nw, full_name: x.target.value })} />
        <Input className="h-8 text-[12px] w-36" placeholder="전화 (선택)" value={nw.phone} onChange={x => setNw({ ...nw, phone: x.target.value })} />
        <Button type="button" variant="outline" className="h-8 text-[12px]" disabled={!nw.name.trim()}
          onClick={async () => { await run(api('/api/taxi/drivers', 'POST', nw), '기사 추가됨'); setNw({ name: '', full_name: '', phone: '' }) }}>기사 추가</Button>
        {msg && <span className="text-[11px] text-[#2F3941]">{msg}</span>}
      </div>
    </div>
  )
}

// ── 소모품 배정 / 반납 ────────────────────────────────────────────────────────
function MaterialsSection({ drivers, holdings, onChanged }: { drivers: Driver[]; holdings: Holding[]; onChanged: () => void }) {
  const [driverId, setDriverId] = useState('')
  const [q, setQ] = useState('')
  const [items, setItems] = useState<Item[]>([])
  const [item, setItem] = useState<Item | null>(null)
  const [qty, setQty] = useState('')
  const [memo, setMemo] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  async function search() {
    if (!q.trim()) return
    const d = await fetch(`/api/warehouse?${new URLSearchParams({ center: '자재센터', q: q.trim() })}`).then(r => r.json())
    setItems(d.data ?? []); setItem(null)
  }
  async function submit(action: 'assign' | 'return') {
    if (!driverId || !item || !(Number(qty) > 0)) { setMsg('기사·자재·수량을 확인하세요'); return }
    setBusy(true)
    const e = await api('/api/taxi/materials', 'POST', { driver_id: driverId, warehouse_id: item.id, qty: Number(qty), action, memo })
    setBusy(false)
    const dn = drivers.find(d => d.id === driverId)?.name
    setMsg(e ?? `${dn} ${action === 'assign' ? '배정' : '반납'}: ${item.item_name} ${qty}개`)
    if (!e) { setQty(''); setMemo(''); setItem(null); setItems([]); onChanged() }
  }

  return (
    <div className={box}>
      <div className={h}>소모품 배정·반납 <span className="text-[11px] font-normal text-[#8A949C]">— 배정하면 자재센터 재고가 차감되고 이력에 남습니다</span></div>
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <select className={sel} value={driverId} onChange={e => setDriverId(e.target.value)}>
              <option value="">기사 선택</option>
              {drivers.filter(d => d.is_active).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <Input className="h-8 text-[12px] w-40" placeholder="자재 검색 (자재센터)" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === 'Enter' && search()} />
            <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={search}>검색</Button>
          </div>
          {items.length > 0 && (
            <div className="max-h-48 overflow-y-auto rounded border border-[#E3E1DE] text-[12px]">
              {items.map(it => (
                <button type="button" key={it.id} onClick={() => setItem(it)}
                  className={`w-full text-left px-2 py-1 border-b border-[#F1F1F0] ${item?.id === it.id ? 'bg-[#E8F5EF] font-bold' : 'hover:bg-[#F6F6F7]'}`}>
                  {it.item_name} <span className="text-[#8A949C]">재고 {it.quantity}</span>
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2 items-center">
            <span className="text-[12px] min-w-[120px]">{item ? <b>{item.item_name}</b> : <span className="text-[#8A949C]">자재 미선택</span>}</span>
            <Input className="h-8 text-[12px] w-20" inputMode="numeric" placeholder="수량" value={qty} onChange={e => setQty(e.target.value.replace(/\D/g, ''))} />
            <Input className="h-8 text-[12px] w-36" placeholder="메모 (선택)" value={memo} onChange={e => setMemo(e.target.value)} />
            <Button type="button" className="h-8 text-[12px]" disabled={busy} onClick={() => submit('assign')}>배정</Button>
            <Button type="button" variant="outline" className="h-8 text-[12px]" disabled={busy} onClick={() => submit('return')}>반납</Button>
          </div>
          {msg && <div className="text-[11px] text-[#2F3941]">{msg}</div>}
        </div>
        <div className="overflow-x-auto rounded border border-[#E3E1DE]">
          <table className="w-full text-[12px]">
            <thead className="bg-[#F6F6F7] text-[#5A666F]"><tr><th className={th}>기사</th><th className={th}>자재</th><th className={`${th} text-right`}>보유</th></tr></thead>
            <tbody>
              {holdings.length === 0 ? <tr><td colSpan={3} className="px-2 py-6 text-center text-[#8A949C]">보유 소모품 없음</td></tr>
                : holdings.map(x => (
                  <tr key={`${x.driver_id}|${x.item_name}`} className="border-t border-[#F1F1F0]">
                    <td className={td}>{drivers.find(d => d.id === x.driver_id)?.name ?? '?'}</td>
                    <td className={td}>{x.item_name}</td>
                    <td className={`${td} text-right font-mono`}>{x.qty}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ── 코스 (기사별 A/B/C, 방문 순서·기준재고) ──────────────────────────────────
function CoursesSection({ drivers, dealers, courses, onChanged }: { drivers: Driver[]; dealers: Dealer[]; courses: Course[]; onChanged: () => void }) {
  const [driverId, setDriverId] = useState('')
  const [code, setCode] = useState<'A' | 'B' | 'C'>('A')
  const [rows, setRows] = useState<CourseDealer[]>([])
  const [label, setLabel] = useState('')
  const [add, setAdd] = useState('')
  const [msg, setMsg] = useState('')
  const dealerName = useMemo(() => new Map(dealers.map(d => [d.id, d.name])), [dealers])

  useEffect(() => { if (!driverId && drivers.length) setDriverId(drivers[0].id) }, [drivers, driverId])
  useEffect(() => {
    const c = courses.find(c => c.driver_id === driverId && c.code === code)
    setRows(c?.dealers.map(({ dealer_id, std_t600, std_t300, std_modem }) => ({ dealer_id, std_t600, std_t300, std_modem })) ?? [])
    setLabel(c?.label ?? ''); setMsg('')
  }, [courses, driverId, code])

  function move(i: number, dir: -1 | 1) {
    const j = i + dir; if (j < 0 || j >= rows.length) return
    const n = [...rows];[n[i], n[j]] = [n[j], n[i]]; setRows(n)
  }
  function setStd(i: number, k: 'std_t600' | 'std_t300' | 'std_modem', v: string) {
    const n = [...rows]; n[i] = { ...n[i], [k]: v === '' ? null : Number(v) }; setRows(n)
  }
  async function save() {
    const e = await api('/api/taxi/courses', 'PUT', { driver_id: driverId, code, label, dealers: rows })
    setMsg(e ?? '코스 저장됨'); if (!e) onChanged()
  }

  return (
    <div className={box}>
      <div className={h}>코스 <span className="text-[11px] font-normal text-[#8A949C]">— 기사 앱에서 오늘 조의 대리점이 이 순서로 위에 표시됩니다</span></div>
      <div className="flex flex-wrap gap-2 items-center">
        <select className={sel} value={driverId} onChange={e => setDriverId(e.target.value)}>
          {drivers.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        {(['A', 'B', 'C'] as const).map(c => (
          <Button key={c} type="button" variant={code === c ? 'default' : 'outline'} className="h-8 text-[12px] w-10" onClick={() => setCode(c)}>{c}</Button>
        ))}
        <Input className="h-8 text-[12px] w-28" placeholder="이름 (예: 1서울)" value={label} onChange={e => setLabel(e.target.value)} />
      </div>
      <div className="overflow-x-auto rounded border border-[#E3E1DE]">
        <table className="w-full text-[12px]">
          <thead className="bg-[#F6F6F7] text-[#5A666F]"><tr>
            <th className={th}>순서</th><th className={th}>대리점</th><th className={th}>T600 기준</th><th className={th}>T300 기준</th><th className={th}>모뎀 기준</th><th className={th}></th>
          </tr></thead>
          <tbody>
            {rows.length === 0 ? <tr><td colSpan={6} className="px-2 py-6 text-center text-[#8A949C]">대리점 없음</td></tr>
              : rows.map((r, i) => (
                <tr key={r.dealer_id} className="border-t border-[#F1F1F0]">
                  <td className={td}>
                    <div className="flex items-center gap-0.5">
                      <span className="w-5 text-right">{i + 1}</span>
                      <button type="button" aria-label="위로" onClick={() => move(i, -1)}><ChevronUp size={14} /></button>
                      <button type="button" aria-label="아래로" onClick={() => move(i, 1)}><ChevronDown size={14} /></button>
                    </div>
                  </td>
                  <td className={`${td} font-bold`}>{dealerName.get(r.dealer_id) ?? '?'}</td>
                  {(['std_t600', 'std_t300', 'std_modem'] as const).map(k => (
                    <td key={k} className={td}><Input className="h-7 text-[12px] w-16" inputMode="numeric" value={r[k] ?? ''} onChange={e => setStd(i, k, e.target.value.replace(/\D/g, ''))} /></td>
                  ))}
                  <td className={td}><button type="button" aria-label="빼기" onClick={() => setRows(rows.filter((_, j) => j !== i))}><X size={14} /></button></td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <select className={sel} value={add} onChange={e => setAdd(e.target.value)}>
          <option value="">대리점 추가…</option>
          {dealers.filter(d => d.is_active && !rows.some(r => r.dealer_id === d.id)).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <Button type="button" variant="outline" className="h-8 text-[12px]" disabled={!add}
          onClick={() => { setRows([...rows, { dealer_id: add, std_t600: null, std_t300: null, std_modem: null }]); setAdd('') }}>추가</Button>
        <Button type="button" className="h-8 text-[12px]" disabled={!driverId} onClick={save}>코스 저장</Button>
        {msg && <span className="text-[11px] text-[#2F3941]">{msg}</span>}
      </div>
    </div>
  )
}

// ── 대리점 ────────────────────────────────────────────────────────────────────
type DealerForm = { name: string; aliases: string; address: string; office_phone: string }
const emptyDealer: DealerForm = { name: '', aliases: '', address: '', office_phone: '' }

function DealersSection({ dealers, onChanged }: { dealers: Dealer[]; onChanged: () => void }) {
  const [search, setSearch] = useState('')
  const [editId, setEditId] = useState<string | null>(null)
  const [form, setForm] = useState<DealerForm>(emptyDealer)
  const [nw, setNw] = useState<DealerForm>(emptyDealer)
  const [msg, setMsg] = useState('')

  const list = useMemo(() => {
    const s = search.trim().toLowerCase()
    return s ? dealers.filter(d => [d.name, ...d.aliases, d.address ?? ''].some(v => v.toLowerCase().includes(s))) : dealers
  }, [dealers, search])

  async function run(p: Promise<string | null>, ok: string) { const e = await p; setMsg(e ?? ok); if (!e) onChanged(); return !e }
  const fields = (f: DealerForm, set: (f: DealerForm) => void) => (<>
    <Input className="h-7 text-[12px] w-28" placeholder="대리점명" value={f.name} onChange={e => set({ ...f, name: e.target.value })} />
    <Input className="h-7 text-[12px] w-40" placeholder="별칭 (쉼표 구분)" value={f.aliases} onChange={e => set({ ...f, aliases: e.target.value })} />
    <Input className="h-7 text-[12px] w-56" placeholder="주소" value={f.address} onChange={e => set({ ...f, address: e.target.value })} />
    <Input className="h-7 text-[12px] w-28" placeholder="사무실 전화" value={f.office_phone} onChange={e => set({ ...f, office_phone: e.target.value })} />
  </>)

  return (
    <div className={box}>
      <div className="flex flex-wrap items-center gap-2">
        <div className={h}>대리점 <span className="text-[11px] font-normal text-[#8A949C]">{dealers.length}곳 · 별칭 = 엑셀/기존 기록의 다른 표기</span></div>
        <Input className="h-8 text-[12px] w-48 ml-auto" placeholder="검색" value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      <div className="overflow-x-auto rounded border border-[#E3E1DE] max-h-96">
        <table className="w-full text-[12px]">
          <thead className="sticky top-0 bg-[#F6F6F7] text-[#5A666F]"><tr>
            <th className={th}>대리점명</th><th className={th}>별칭</th><th className={th}>주소</th><th className={th}>사무실</th><th className={th}>사용</th><th className={th}></th>
          </tr></thead>
          <tbody>
            {list.map(d => editId === d.id ? (
              <tr key={d.id} className="border-t border-[#F1F1F0] bg-[#FFFBEA]">
                <td colSpan={5} className={td}><div className="flex flex-wrap gap-1">{fields(form, setForm)}</div></td>
                <td className={td}>
                  <div className="flex gap-1">
                    <Button type="button" className="h-7 text-[11px] px-2" onClick={async () => { if (await run(api('/api/taxi/dealers', 'PATCH', { id: d.id, ...form }), '저장됨')) setEditId(null) }}>저장</Button>
                    <Button type="button" variant="outline" className="h-7 text-[11px] px-2" onClick={() => setEditId(null)}>취소</Button>
                  </div>
                </td>
              </tr>
            ) : (
              <tr key={d.id} className={`border-t border-[#F1F1F0] ${d.is_active ? '' : 'text-[#8A949C]'}`}>
                <td className={`${td} font-bold`}>{d.name}</td>
                <td className={td}>{d.aliases.join(', ')}</td>
                <td className={td}>{d.address}</td>
                <td className={td}>{d.office_phone}</td>
                <td className={td}><input type="checkbox" checked={d.is_active} onChange={e => run(api('/api/taxi/dealers', 'PATCH', { id: d.id, is_active: e.target.checked }), '저장됨')} /></td>
                <td className={td}><Button type="button" variant="outline" className="h-7 text-[11px] px-2"
                  onClick={() => { setEditId(d.id); setForm({ name: d.name, aliases: d.aliases.join(', '), address: d.address ?? '', office_phone: d.office_phone ?? '' }) }}>수정</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-1 items-center">
        {fields(nw, setNw)}
        <Button type="button" variant="outline" className="h-7 text-[12px]" disabled={!nw.name.trim()}
          onClick={async () => { if (await run(api('/api/taxi/dealers', 'POST', nw), '대리점 추가됨')) setNw(emptyDealer) }}>대리점 추가</Button>
        {msg && <span className="text-[11px] text-[#2F3941]">{msg}</span>}
      </div>
    </div>
  )
}
