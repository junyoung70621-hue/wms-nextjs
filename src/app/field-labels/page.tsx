import { redirect } from 'next/navigation'
import QRCode from 'qrcode'
import { getSession } from '@/lib/session'
import { supabase } from '@/lib/supabase'
import { manageableCenters, fieldLabel, type FieldQr } from '@/lib/field'
import PrintButton from '../rack-labels/PrintButton'

// 현장 QR 라벨 인쇄 (센터 창고 1장 + 직원별 차량 1장). 운영 도메인 고정 — 인쇄 후 URL 유지, 무효화는 재발급으로
const ORIGIN = process.env.APP_URL || 'https://amwarehouse.vercel.app'
type SP = Promise<{ [key: string]: string | string[] | undefined }>

export default async function FieldLabelsPage({ searchParams }: { searchParams: SP }) {
  const centers = manageableCenters((await getSession()).user)
  if (!centers.length) redirect('/dashboard')
  const p = (await searchParams).center
  const want = Array.isArray(p) ? p[0] : p
  const center = want && centers.includes(want) ? want : centers[0]

  const { data, error } = await supabase.from('field_qr').select('*').eq('center', center).eq('active', true)
    .order('kind').order('name')
  if (error) return <div className="p-6 text-[13px] text-[#D60051]">불러오기 실패: {error.message}</div>

  const labels = await Promise.all(((data ?? []) as FieldQr[]).map(async q => ({
    ...q,
    svg: await QRCode.toString(`${ORIGIN}/f/${q.token}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }),
  })))

  return (
    <main className="min-h-screen bg-white p-6 print:p-0">
      <style>{'@page { size: A4; margin: 8mm } .qr svg { width: 100%; height: 100% }'}</style>
      <div className="flex items-center justify-between gap-3 mb-5 print:hidden">
        <div>
          <h1 className="text-[18px] font-bold text-[#111111]">{center} 현장 QR 라벨</h1>
          <p className="text-[12px] text-[#5A666F] mt-0.5">창고 1장 + 차량 {labels.filter(l => l.kind === 'staff').length}장 · 창고 QR은 창고에, 차량 QR은 각자 차량에 부착</p>
        </div>
        <PrintButton />
      </div>
      {labels.length === 0 ? (
        <p className="text-[13px] text-[#8A949C]">QR이 없습니다. 현장 차량 QR 관리 화면을 먼저 열어 주세요.</p>
      ) : (
        <div className="grid grid-cols-3 gap-[3mm] w-[194mm]">
          {labels.map(l => (
            <div key={l.id} className="label flex flex-col items-center justify-center border border-dashed border-[#9AA3AA] h-[62mm] px-[2mm] break-inside-avoid">
              <div className="text-[8pt] text-[#5A666F] leading-none">{l.kind === 'center' ? '센터 창고 — 가져가기·반납' : '차량 — A/S 사용'}</div>
              <div className="text-[12pt] font-bold text-[#111111] leading-tight mt-[1.5mm] text-center">{fieldLabel(l)}</div>
              <div className="qr w-[40mm] h-[40mm] mt-[2mm]" dangerouslySetInnerHTML={{ __html: l.svg }} />
            </div>
          ))}
        </div>
      )}
    </main>
  )
}
