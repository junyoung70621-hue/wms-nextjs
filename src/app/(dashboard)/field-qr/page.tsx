import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import { manageableCenters } from '@/lib/field'
import FieldQrContent from './FieldQrContent'

// 현장 차량 QR 관리 — 관리자(5개 센터) / 버스센터 센터장(본인 센터)
export default async function FieldQrPage() {
  const u = (await getSession()).user
  if (!manageableCenters(u).length) redirect('/dashboard')
  return <FieldQrContent />
}
