import { redirect } from 'next/navigation'
import QRCode from 'qrcode'
import { getSession } from '@/lib/session'
import { supabase } from '@/lib/supabase'
import { manageableCenters, fieldLabel, type FieldQr } from '@/lib/field'
import { fieldQrAdmin } from '@/constants/centers'
import PrintButton from '../rack-labels/PrintButton'

// 현장 QR 인쇄. 운영 도메인 고정 — 인쇄 후 URL 유지, 무효화는 재발급으로
//  ?kind=center : 창고 QR 1장을 A4 한 장에 크게 / 기본 : 차량 QR 라벨(A4 3열)
const ORIGIN = process.env.APP_URL || 'https://amwarehouse.vercel.app'
type SP = Promise<{ [key: string]: string | string[] | undefined }>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

export default async function FieldLabelsPage({ searchParams }: { searchParams: SP }) {
  const u = (await getSession()).user
  const centers = manageableCenters(u)
  if (!centers.length || !fieldQrAdmin(u!.role)) redirect('/dashboard') // 센터원은 인쇄 불가
  const sp = await searchParams
  const want = one(sp.center)
  const center = want && centers.includes(want) ? want : centers[0]
  const kind = one(sp.kind) === 'center' ? 'center' : 'staff'

  const { data, error } = await supabase.from('field_qr').select('*')
    .eq('center', center).eq('kind', kind).eq('active', true).order('name')
  if (error) return <div className="p-6 text-[13px] text-[#D60051]">불러오기 실패: {error.message}</div>

  const labels = await Promise.all(((data ?? []) as FieldQr[]).map(async q => ({
    ...q,
    svg: await QRCode.toString(`${ORIGIN}/f/${q.token}`, { type: 'svg', margin: 1, errorCorrectionLevel: kind === 'center' ? 'Q' : 'M' }),
  })))
  const href = (k: string) => `/field-labels?center=${encodeURIComponent(center)}${k === 'center' ? '&kind=center' : ''}`
  const tab = (k: string, label: string) => (
    <a href={href(k)} className={`h-8 px-3 inline-flex items-center text-[12px] rounded-md border ${kind === k ? 'border-[#D60051] bg-[#FCEEF3] text-[#D60051] font-semibold' : 'border-[#E3E1DE] text-[#2F3941]'}`}>{label}</a>
  )

  return (
    <main className="min-h-screen bg-white p-6 print:p-0">
      <style>{'@page { size: A4; margin: 8mm } .qr svg { width: 100%; height: 100% }'}</style>
      <div className="flex items-center justify-between gap-3 mb-5 print:hidden">
        <div>
          <h1 className="text-[18px] font-bold text-[#111111]">{center} 현장 QR 인쇄</h1>
          <div className="flex gap-1.5 mt-2">
            {tab('center', '창고 QR (A4 크게)')}
            {tab('staff', '차량 QR 라벨 (직원별)')}
          </div>
        </div>
        <PrintButton />
      </div>

      {labels.length === 0 ? (
        <p className="text-[13px] text-[#8A949C]">
          {kind === 'center' ? '창고 QR이 없습니다. 현장 차량 관리 화면을 먼저 열어 주세요.' : '등록된 현장직원이 없습니다. 관리 화면에서 직원을 추가해 주세요.'}
        </p>
      ) : kind === 'center' ? (
        // A4 한 장(194×281mm)에 창고 QR 1장 크게 — 벽 부착용
        <div className="w-[194mm] h-[270mm] border border-dashed border-[#9AA3AA] print:border-0 flex flex-col items-center justify-center text-center">
          <div className="text-[16pt] text-[#5A666F]">현장직원 자재 가져가기 · 반납</div>
          <div className="text-[34pt] font-bold text-[#111111] leading-tight mt-[4mm]">{fieldLabel(labels[0])}</div>
          <div className="qr w-[140mm] h-[140mm] mt-[8mm]" dangerouslySetInnerHTML={{ __html: labels[0].svg }} />
          <div className="text-[14pt] text-[#2F3941] mt-[8mm] leading-relaxed">
            휴대폰 카메라로 찍고 → 내 이름 선택 → <b>가져가기 / 반납</b> 선택<br />
            <span className="text-[11pt] text-[#8A949C]">센터 재고는 그대로, 내 차량 재고만 바뀝니다</span>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-[3mm] w-[194mm]">
          {labels.map(l => (
            <div key={l.id} className="label flex flex-col items-center justify-center border border-dashed border-[#9AA3AA] h-[62mm] px-[2mm] break-inside-avoid">
              <div className="text-[8pt] text-[#5A666F] leading-none">차량 — A/S 사용</div>
              <div className="text-[12pt] font-bold text-[#111111] leading-tight mt-[1.5mm] text-center">{fieldLabel(l)}</div>
              <div className="qr w-[40mm] h-[40mm] mt-[2mm]" dangerouslySetInnerHTML={{ __html: l.svg }} />
            </div>
          ))}
        </div>
      )}
    </main>
  )
}
