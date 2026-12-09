import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import { manageableCenters } from '@/lib/field'
import FieldQrContent from './FieldQrContent'

// 현장 차량 QR 관리 — 관리자(5개 센터) / 버스센터 센터장·센터원(본인 센터, 센터원은 창고 QR 재발급 불가)
export default async function FieldQrPage() {
  const u = (await getSession()).user
  if (!manageableCenters(u).length) redirect('/dashboard')
  return <FieldQrContent />
}
