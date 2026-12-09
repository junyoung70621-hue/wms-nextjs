import { NextResponse } from 'next/server'
import { checkPin, getQrSession, hubStaff, QR_PIN_REQUIRED } from '@/lib/qrSession'

// POST {pin, userId?}: PIN 확인 → 작업자(자재센터 직원) 지정. userId 없거나 무효면 직원 목록 반환
export async function POST(request: Request) {
  const { pin, userId } = await request.json().catch(() => ({}))
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local'

  if (QR_PIN_REQUIRED) {
    const r = checkPin(pin, ip)
    if (r === 'unset') return NextResponse.json({ error: 'QR 비밀번호가 설정되지 않았습니다 (관리자 문의)' }, { status: 503 })
    if (r === 'locked') return NextResponse.json({ error: '실패가 많아 잠시 잠겼습니다. 15분 후 다시 시도해 주세요.' }, { status: 429 })
    if (r === 'wrong') return NextResponse.json({ error: '비밀번호가 틀렸습니다' }, { status: 401 })
  }

  const staff = await hubStaff()
  const me = staff.find(s => s.id === userId)
  if (!me) return NextResponse.json({ needUser: true, staff })

  const s = await getQrSession()
  s.userId = me.id
  await s.save()
  return NextResponse.json({ ok: true, name: me.name })
}

// DELETE: 작업자 변경(PIN 세션 해제)
export async function DELETE() {
  const s = await getQrSession()
  s.destroy()
  return NextResponse.json({ ok: true })
}
