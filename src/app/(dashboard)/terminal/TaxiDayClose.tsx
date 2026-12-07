'use client'

// 업무마감 메일 — 이동출고현황 엑셀(+비고 열) 올림 → 미리보기 → 메일 발송 (서버: /api/taxi/day-close)
import { useState } from 'react'
import { Loader2, Mail, Send, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from './TaxiHoldingsEdit'

const Spin = () => <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />

export function DayCloseDialog({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [pad, setPad] = useState('')
  const [extra, setExtra] = useState('')
  const [view, setView] = useState<{ html: string; rows: number; to: string[]; summary: { localDealers: string[]; unknownIn: number } } | null>(null)
  const [busy, setBusy] = useState<'' | 'preview' | 'send'>('')
  const [ask, setAsk] = useState(false)
  const [err, setErr] = useState('')

  async function call(action: 'preview' | 'send', f = file) {
    if (!f) return
    setBusy(action); setErr(''); setAsk(false)
    const fd = new FormData()
    fd.set('file', f); fd.set('action', action); fd.set('pad', pad); fd.set('extra', extra)
    try {
      const r = await fetch('/api/taxi/day-close', { method: 'POST', body: fd })
      const d = await r.json().catch(() => ({ error: `서버 응답 오류 (${r.status})` }))
      if (!r.ok || d.error) throw new Error(d.error ?? '처리하지 못했습니다')
      if (action === 'send') onDone(`✅ 업무마감 메일을 보냈습니다 → ${d.to.join(', ')}`)
      else setView(d)
    } catch (e) { setErr(e instanceof Error ? e.message : '처리하지 못했습니다') }
    setBusy('')
  }

  return (
    <Modal wide title="업무마감 메일" icon={<Mail size={16} className="text-[#D60051]" />} onClose={onClose}
      footer={<>
        {view && <span className="mr-auto self-center text-[12px] text-[#5A666F]">받는 사람: {view.to.join(', ')}</span>}
        <Button type="button" variant="outline" className="h-8 text-[12px]" onClick={onClose}>닫기</Button>
        {ask ? (
          <Button type="button" className="h-8 text-[12px] gap-1.5 bg-[#D60051] hover:bg-[#A3003D] text-white" disabled={!!busy} onClick={() => call('send')}>
            {busy === 'send' ? <Spin /> : <Send size={14} />} 네, 보냅니다
          </Button>
        ) : (
          <Button type="button" className="h-8 text-[12px] gap-1.5 bg-[#D60051] hover:bg-[#A3003D] text-white" disabled={!view || !!busy} onClick={() => setAsk(true)}>
            <Send size={14} /> 메일 보내기
          </Button>
        )}
      </>}>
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
        <b>해지</b>·<b>사용중</b> → 해지 단말기 / <b>예비품</b> → 예비품 불량 예상 / <b>대폐차</b> → 대폐차 / <b>지방</b> → 지방 / 그 밖의 글 → 특이사항(같은 글끼리 묶음).
        서울 = A·B·C조 코스 대리점 + 에스티에이파트너스, 나머지는 지방. 입고는 엑셀에 대리점이 없어 기사 앱 회수 기록의 대리점으로 나눕니다. 기사 앱 대폐차 번호도 자동 반영.
      </p>
      <label className="block space-y-1">
        <span className="block font-bold text-[#111111]">3. 특이사항 추가 <span className="font-normal text-[#8A949C]">(한 줄에 하나, 없으면 비움)</span></span>
        <textarea value={extra} onChange={e => setExtra(e.target.value)} rows={2}
          className="w-full rounded-md border border-[#E3E1DE] px-2 py-1.5 text-[13px] focus-visible:outline-2 focus-visible:outline-[#D60051]" />
      </label>
      <div className="flex items-center gap-2">
        <span className="font-bold text-[#111111]">미리보기</span>
        {view && <span className="text-[12px] text-[#8A949C]">엑셀 {view.rows}줄</span>}
        <Button type="button" variant="outline" className="ml-auto h-7 text-[11px] gap-1" disabled={!file || !!busy} onClick={() => call('preview')}>
          {busy === 'preview' ? <Spin /> : <RefreshCw size={12} />} 패드·특이사항 반영
        </Button>
      </div>
      {view && view.summary.localDealers.length > 0 && (
        <p className="text-[12px] text-[#5A666F]">출고 <b>지방</b>으로 센 대리점: {view.summary.localDealers.join(', ')} <span className="text-[#8A949C]">(A·B·C조 대리점인데 여기 있으면 이름 표기가 다른 것이니 「기사·대리점」 탭에서 별칭으로 넣어 주세요)</span></p>
      )}
      {view && view.summary.unknownIn > 0 && (
        <p className="text-[12px] text-[#96620A]">입고 {view.summary.unknownIn}대는 기사 앱 회수 기록이 없어 대리점을 몰라 <b>대리점 불량(서울)</b>로 셌습니다. 지방이면 비고에 <b>지방</b>이라고 적어 주세요.</p>
      )}
      {err && <div role="alert" className="rounded-md bg-[#FDF5F8] px-3 py-2 text-[12px] text-[#D60051]">{err}</div>}
      {ask && view && <div role="alert" className="rounded-md bg-[#FCF5E9] px-3 py-2 text-[12px] text-[#8a6d00]">{view.to.join(', ')} 에게 이 내용과 정리한 엑셀(일자·흐름 순 + 비고)을 보냅니다. 아래 [네, 보냅니다]를 누르세요.</div>}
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
