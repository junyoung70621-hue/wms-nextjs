'use client'
// 납품확인서 소모품 줄 편집 (서버: /api/taxi/confirm-items). 기사 앱이 확인서 엑셀 소모품 칸과 기사 앱 입력 목록에 씀
import { useEffect, useRef, useState } from 'react'
import { Loader2, ArrowUp, ArrowDown, Trash2, Plus, Save, RotateCcw, ListChecks } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from './TaxiHoldingsEdit'

type Item = { name: string; split?: boolean }
type Row = Item & { id: number }
type Info = { items: Item[]; defaults: Item[]; rows: number; saved: boolean; ready: boolean; updated: string | null }
/** 비교용: 빈 줄 빼고 이름·나눔만 */
const sig = (rs: Item[]) => JSON.stringify(rs.filter(r => r.name.trim()).map(r => [r.name.trim(), !!r.split]))

export function ConfirmItemsDialog({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<Info | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const [saving, setSaving] = useState(false)
  const nextId = useRef(0)
  const withIds = (items: Item[]): Row[] => items.map(i => ({ ...i, id: nextId.current++ }))

  useEffect(() => {
    let alive = true
    fetch('/api/taxi/confirm-items').then(async r => {
      const d = await r.json().catch(() => ({}))
      if (!alive) return
      if (!r.ok) { setMsg({ text: d.error ?? '불러오지 못했습니다', error: true }); return }
      setInfo(d); setRows(d.items.map((i: Item) => ({ ...i, id: nextId.current++ })))
    }).catch(() => alive && setMsg({ text: '불러오지 못했습니다', error: true }))
    return () => { alive = false }
  }, [])

  const changed = !!info && sig(rows) !== sig(info.items)
  const set = (id: number, p: Partial<Item>) => setRows(rs => rs.map(r => (r.id === id ? { ...r, ...p } : r)))
  const move = (i: number, d: -1 | 1) => setRows(rs => {
    const j = i + d
    if (j < 0 || j >= rs.length) return rs
    const n = [...rs]; [n[i], n[j]] = [n[j], n[i]]; return n
  })

  async function save() {
    setSaving(true); setMsg(null)
    try {
      const r = await fetch('/api/taxi/confirm-items', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: rows.map(({ name, split }) => ({ name, split })) }) })
      const d = await r.json().catch(() => ({ error: `서버 응답 오류 (${r.status})` }))
      if (!r.ok || d.error) throw new Error(d.error)
      setInfo(v => v && { ...v, items: d.items, saved: true, updated: '방금' }); setRows(withIds(d.items))
      setMsg({ text: '저장했습니다. 지금부터 받는 납품확인서 엑셀과, 기사 앱을 다시 열 때의 소모품 목록에 반영됩니다.' })
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : '저장하지 못했습니다', error: true }) }
    setSaving(false)
  }

  const max = info?.rows ?? 14
  let line = 0   // 빈 이름 줄은 저장할 때 빠지므로 번호에서도 뺌
  return (
    <Modal title="납품확인서 소모품 줄" icon={<ListChecks size={16} className="text-[#D60051]" />} onClose={onClose}
      footer={<>
        <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={onClose}>닫기</Button>
        <Button type="button" className="h-8 text-[12px] gap-1.5 bg-[#D60051] hover:bg-[#A3003D] text-white" disabled={!changed || saving} onClick={save}>
          {saving ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : <Save size={14} />} 저장
        </Button>
      </>}>
      <p className="text-[12px] text-[#5A666F] leading-relaxed">
        납품확인서 오른쪽 <b>소모품</b> 칸에 위에서부터 {max}줄이 들어가고, 넘는 품목은 <b>기타 소모품자재</b> 칸에 적힙니다.
        <b> 신규/재활용</b>을 켜면 그 줄이 두 칸으로 나뉩니다. 기사 앱의 <b>납품확인서 소모품</b> 목록도 같이 바뀝니다.
      </p>
      {info && <p className="text-[12px] text-[#8A949C]">{info.saved ? `저장된 목록 (${info.updated})` : '기본 목록 (아직 저장 안 함)'}{changed && ' — 바뀜'}</p>}
      {info && !info.ready && <p className="text-[12px] text-[#96620A]">저장에는 DB 설정이 필요합니다 (db_migrations/app_settings.sql).</p>}
      {!info && !msg ? (
        <div role="status" className="flex items-center justify-center gap-2 py-8 text-[12px] text-[#8A949C]"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" />불러오는 중…</div>
      ) : info && (
        <ol className="space-y-1">
          {rows.map((r, i) => {
            const n = r.name.trim() ? ++line : null
            return (
              <li key={r.id} className="flex items-center gap-1.5">
                <span className={`w-8 shrink-0 text-right text-[11px] tabular-nums ${n && n > max ? 'text-[#C2410C] font-semibold' : 'text-[#8A949C]'}`}>{n ? (n > max ? '기타' : n) : ''}</span>
                <input value={r.name} onChange={e => set(r.id, { name: e.target.value })} maxLength={30} aria-label={`${i + 1}번째 품목 이름`} placeholder="품목 이름"
                  className="h-8 min-w-0 flex-1 rounded-md border border-[#E3E1DE] px-2 text-[13px] focus-visible:outline-2 focus-visible:outline-[#D60051]" />
                <label className="flex shrink-0 items-center gap-1 text-[11px] text-[#5A666F]">
                  <input type="checkbox" checked={!!r.split} onChange={e => set(r.id, { split: e.target.checked })} className="size-3.5" />신규/재활용
                </label>
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`${r.name || '빈 줄'} 위로`} className="rounded p-1 text-[#5A666F] hover:bg-[#F1F1F0] disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-[#D60051]"><ArrowUp size={14} /></button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === rows.length - 1} aria-label={`${r.name || '빈 줄'} 아래로`} className="rounded p-1 text-[#5A666F] hover:bg-[#F1F1F0] disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-[#D60051]"><ArrowDown size={14} /></button>
                <button type="button" onClick={() => setRows(rs => rs.filter(x => x.id !== r.id))} aria-label={`${r.name || '빈 줄'} 빼기`} className="rounded p-1 text-[#C2410C] hover:bg-[#FDECEC] focus-visible:outline-2 focus-visible:outline-[#D60051]"><Trash2 size={14} /></button>
              </li>
            )
          })}
        </ol>
      )}
      {info && (
        <div className="flex gap-2">
          <Button type="button" variant="outline" className="h-7 text-[11px] gap-1" onClick={() => setRows(rs => [...rs, { name: '', id: nextId.current++ }])}><Plus size={12} /> 줄 추가</Button>
          <Button type="button" variant="outline" className="h-7 text-[11px] gap-1 ml-auto" onClick={() => setRows(withIds(info.defaults))}><RotateCcw size={12} /> 기본 목록으로</Button>
        </div>
      )}
      {msg && <p role={msg.error ? 'alert' : 'status'} className={`text-[12px] ${msg.error ? 'text-[#C2410C]' : 'text-[#1F7A3E]'}`}>{msg.text}</p>}
    </Modal>
  )
}
