import { notFound } from 'next/navigation'
import { fieldByToken, fieldLabel } from '@/lib/field'
import FieldClient from './FieldClient'

// 현장 QR 화면 (로그인 없음) — 센터 창고 QR: 가져가기/반납, 차량 QR: A/S 사용
export default async function FieldPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const qr = await fieldByToken(token).catch(() => null)
  if (!qr) notFound()
  return <FieldClient token={token} kind={qr.kind} center={qr.center} title={fieldLabel(qr)} />
}
