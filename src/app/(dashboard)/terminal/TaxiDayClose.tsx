'use client'

// 업무마감 메일 — 이동출고현황 엑셀(+비고 열) 올림 → 미리보기 → 메일 발송 (서버: /api/taxi/day-close)
import { useEffect, useState } from 'react'
import { Loader2, Mail, Send, RefreshCw, X, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from './TaxiHoldingsEdit'

const Spin = () => <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/
type Saved = { to: string[]; saved: boolean; ready: boolean; updated: string | null }

/** 받는 사람: 저장된 목록을 불러와 고치고 [저장]. 저장 안 해도 지금 목록으로 보냄 */
function Recipients({ to, setTo, disabled }: { to: string[]; setTo: (v: string[]) => void; disabled: boolean }) {
  const [info, setInfo] = useState<Saved | null>(null)
  const [add, setAdd] = useState('')
  const [msg, setMsg] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let alive = true
    fetch('/api/taxi/day-close').then(r => r.json()).then((d: Saved) => { if (alive && d.to) { setInfo(d); setTo(d.to) } }).catch(() => {})
    return () => { alive = false }
  }, [setTo])
  const changed = !!info && to.join(',') !== info.to.join(',')
  function push() {
    const list = add.split(/[,;\s]+/).map(x => x.trim()).filter(Boolean)
    const wrong = list.find(x => !EMAIL.test(x))
    if (wrong) { setMsg(`메일 주소가 올바르지 않습니다: ${wrong}`); return }
    setTo([...new Set([...to, ...list])]); setAdd(''); setMsg('')
  }
  async function save() {
    setSaving(true); setMsg('')
    try {
      const r = await fetch('/api/taxi/day-close', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to }) })
      const d = await r.json().catch(() => ({ error: `서버 응답 오류 (${r.status})` }))
      if (!r.ok || d.error) throw new Error(d.error)
      setInfo({ to: d.to, saved: true, ready: true, updated: '방금' }); setMsg('저장했습니다. 다음부터 이 목록으로 시작합니다.')
    } catch (e) { setMsg(e instanceof Error ? e.message : '저장하지 못했습니다') }
    setSaving(false)
  }
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="font-bold text-[#111111]">받는 사람</span>
        <span className="text-[12px] text-[#8A949C]">
          {!info ? '불러오는 중…' : info.saved ? `저장된 목록 (${info.updated})` : '기본값 (아직 저장 안 함)'}{changed && ' — 바뀜'}
        </span>
        <Button type="button" variant="outline" className="ml-auto h-7 text-[11px] gap-1" disabled={!changed || saving || !to.length} onClick={save}>
          {saving ? <Spin /> : <Save size={12} />} 이 목록 저장
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-[#E3E1DE] p-1.5">
        {to.map(m => (
          <span key={m} className="inline-flex items-center gap-1 rounded bg-[#FCEEF3] pl-2 pr-1 py-0.5 text-[12px] text-[#111111]">
            {m}
            <button type="button" aria-label={`${m} 빼기`} disabled={disabled} onClick={() => setTo(to.filter(x => x !== m))}
              className="rounded p-0.5 text-[#5A666F] hover:bg-white focus-visible:outline-2 focus-visible:outline-[#D60051]"><X size={12} /></button>
          </span>
        ))}
        <input value={add} onChange={e => setAdd(e.target.value)} disabled={disabled}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); push() } }} onBlur={() => add.trim() && push()}
          placeholder={to.length ? '주소 추가 (Enter)' : '메일 주소를 넣고 Enter'} aria-label="받는 사람 추가"
          className="h-7 min-w-48 flex-1 px-1 text-[12px] outline-none" />
      </div>
      {info && !info.ready && <p className="text-[12px] text-[#96620A]">목록 저장에는 DB 설정이 필요합니다 (db_migrations/app_settings.sql). 저장 없이 보내기는 됩니다.</p>}
      {msg && <p role="status" className="text-[12px] text-[#5A666F]">{msg}</p>}
    </div>
  )
}

export function DayCloseDialog({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [pad, setPad] = useState('')
  const [extra, setExtra] = useState('')
  const [inUse, setInUse] = useState('')
  const [to, setTo] = useState<string[]>([])
  const [view, setView] = useState<{ html: string; rows: number; summary: { localDealers: string[]; unknownIn: number } } | null>(null)
  const [busy, setBusy] = useState<'' | 'preview' | 'send'>('')
  const [ask, setAsk] = useState(false)
  const [err, setErr] = useState('')

  async function call(action: 'preview' | 'send', f = file) {
    if (!f) return
    setBusy(action); setErr(''); setAsk(false)
    const fd = new FormData()
    fd.set('file', f); fd.set('action', action); fd.set('pad', pad); fd.set('extra', extra); fd.set('inuse', inUse); fd.set('to', to.join(','))
    try {
      const r = await fetch('/api/taxi/day-close', { method: 'POST', body: fd })
      const d = await r.json().catch(() => ({ error: `서버 응답 오류 (${r.status})` }))
      if (!r.ok || d.error) throw new Error(d.error ?? '처리하지 못했습니다')
      if (action === 'send') onDone(`✅ 업무마감 메일을 보냈습니다 → ${d.to.join(', ')} / 팀즈 ${d.teams === null ? '채널 미설정' : d.teams ? '카드 보냄' : '카드 실패'}`)
      else setView(d)
    } catch (e) { setErr(e instanceof Error ? e.message : '처리하지 못했습니다') }
    setBusy('')
  }

  return (
    <Modal wide title="업무마감 메일" icon={<Mail size={16} className="text-[#D60051]" />} onClose={onClose}
      footer={<>
        <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={onClose}>닫기</Button>
        {ask ? (
          <Button type="button" className="h-8 text-[12px] gap-1.5 bg-[#D60051] hover:bg-[#A3003D] text-white" disabled={!!busy} onClick={() => call('send')}>
            {busy === 'send' ? <Spin /> : <Send size={14} />} 네, 보냅니다
          </Button>
        ) : (
          <Button type="button" className="h-8 text-[12px] gap-1.5 bg-[#D60051] hover:bg-[#A3003D] text-white" disabled={!view || !!busy || !to.length} onClick={() => setAsk(true)}>
            <Send size={14} /> 메일 보내기
          </Button>
        )}
      </>}>
      <Recipients to={to} setTo={setTo} disabled={busy === 'send'} />
      <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
        <label className="space-y-1">
          <span className="block font-bold text-[#111111]">1. 이동출고현황 엑셀</span>
          <input type="file" accept=".xlsx" className="block w-full text-[12px] file:mr-2 file:h-8 file:rounded-md file:border file:border-[#E3E1DE] file:bg-white file:px-3"
            onChange={e => { const f = e.target.files?.[0] ?? null; setFile(f); setView(null); if (f) call('preview', f) }} />
        </label>
        <label className="space-y-1">
          <span className="block font-bold text-[#111111]">2. 패드 입고 (ea)</span>
          <Input type="number" min={0} inputMode="numeric" value={pad} onChange={e => setPad(e.target.value)} placeholder="없으면 비움" className="h-9" />
        </label>
      </div>
      <p className="text-[12px] text-[#5A666F] leading-relaxed">
        엑셀 맨 끝에 <b>비고</b> 열을 만들어 적으면 반영됩니다:{' '}
        <b>해지</b>·<b>사용중</b> → 해지 단말기 / <b>예비품</b>·<b>예상</b> → 예비품 불량 예상 / <b>대폐차</b> → 대폐차 / <b>지방</b> → 지방 / 그 밖의 글 → 특이사항(같은 글끼리 묶음).
        서울 = A·B·C조 코스 대리점 + 에스티에이파트너스, 나머지는 지방. 입고는 엑셀에 대리점이 없어 기사 앱 회수 기록의 대리점으로 나눕니다. 기사 앱 대폐차 번호도 자동 반영.
      </p>
      <label className="block space-y-1">
        <span className="block font-bold text-[#111111]">3. 사용중이라 전산 이동이 안 된 단말기 <span className="font-normal text-[#8A949C]">(실물은 입고됐지만 엑셀에 없는 것 — 번호를 줄바꿈·쉼표로, 없으면 비움)</span></span>
        <textarea value={inUse} onChange={e => setInUse(e.target.value)} rows={2} placeholder="예: 182150001, 180700123"
          className="w-full rounded-md border border-[#E3E1DE] px-2 py-1.5 font-mono text-[13px] focus-visible:outline-2 focus-visible:outline-[#D60051]" />
        <span className="block text-[12px] text-[#8A949C]">입고표에 <b>사용중 (전산 미이동)</b> 줄로 들어가고(지방 대리점 회수분은 지방 줄), 특이사항과 첨부 엑셀에도 추가됩니다.</span>
      </label>
      <label className="block space-y-1">
        <span className="block font-bold text-[#111111]">4. 특이사항 추가 <span className="font-normal text-[#8A949C]">(한 줄에 하나, 없으면 비움)</span></span>
        <textarea value={extra} onChange={e => setExtra(e.target.value)} rows={2}
          className="w-full rounded-md border border-[#E3E1DE] px-2 py-1.5 text-[13px] focus-visible:outline-2 focus-visible:outline-[#D60051]" />
      </label>
      <div className="flex items-center gap-2">
        <span className="font-bold text-[#111111]">미리보기</span>
        {view && <span className="text-[12px] text-[#8A949C]">엑셀 {view.rows}줄</span>}
        <Button type="button" variant="outline" className="ml-auto h-7 text-[11px] gap-1" disabled={!file || !!busy} onClick={() => call('preview')}>
          {busy === 'preview' ? <Spin /> : <RefreshCw size={12} />} 입력 내용 반영
        </Button>
      </div>
      {view && view.summary.localDealers.length > 0 && (
        <p className="text-[12px] text-[#5A666F]">출고 <b>지방</b>으로 센 대리점: {view.summary.localDealers.join(', ')} <span className="text-[#8A949C]">(A·B·C조 대리점인데 여기 있으면 이름 표기가 다른 것이니 「기사·대리점」 탭에서 별칭으로 넣어 주세요)</span></p>
      )}
      {view && view.summary.unknownIn > 0 && (
        <p className="text-[12px] text-[#96620A]">입고 {view.summary.unknownIn}대는 기사 앱 회수 기록이 없어 대리점을 몰라 <b>대리점 불량(서울)</b>로 셌습니다. 지방이면 비고에 <b>지방</b>이라고 적어 주세요.</p>
      )}
      {err && <div role="alert" className="rounded-md bg-[#FDF5F8] px-3 py-2 text-[12px] text-[#D60051]">{err}</div>}
      {ask && view && <div role="alert" className="rounded-md bg-[#FCF5E9] px-3 py-2 text-[12px] text-[#8a6d00]">{to.join(', ')} 에게 이 내용과 정리한 엑셀(일자·흐름 순 + 비고)을 보내고, 팀즈에도 같은 내용의 카드를 보냅니다. 아래 [네, 보냅니다]를 누르세요.</div>}
      <div className="min-h-40 overflow-x-auto rounded-md border border-[#E3E1DE] p-4" aria-busy={busy === 'preview'}>
        {busy === 'preview' && !view ? (
          <div className="flex items-center justify-center gap-2 py-12 text-[12px] text-[#8A949C]"><Spin /> 엑셀을 읽고 표를 만드는 중…</div>
        ) : view ? (
          // 서버가 만든 메일 HTML (엑셀·입력 글은 서버에서 글자로 바꿔 넣음)
          <div dangerouslySetInnerHTML={{ __html: view.html }} />
        ) : (
          <div className="py-12 text-center text-[12px] text-[#8A949C]">엑셀을 올리면 보낼 메일이 여기에 보입니다.</div>
        )}
      </div>
    </Modal>
  )
}
