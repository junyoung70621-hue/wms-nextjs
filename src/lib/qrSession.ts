import { getIronSession } from 'iron-session'
import { cookies } from 'next/headers'
import { timingSafeEqual } from 'crypto'
import { getSession } from './session'
import { supabase } from './supabase'

// 박스 QR 화면 전용 세션 — 4자리 PIN(QR_PIN env)으로 열림, 박스 조회·수량 증감·품명/ERP/분류 수정 허용 (위치 변경 불가)
type QrSession = { userId?: string }

// PIN 사용 여부. 2026-12-09 사용자 요청으로 일단 끔 → QR 찍으면 작업자만 고르고 바로 사용. 다시 켜려면 true
// 꺼져 있으면 QR 주소(렉·박스)만 알면 누구나 자재센터 직원 이름으로 수량·정보를 바꿀 수 있음
export const QR_PIN_REQUIRED = false

export async function getQrSession() {
  return getIronSession<QrSession>(await cookies(), {
    password: process.env.SESSION_SECRET!,
    cookieName: 'wms-qr',
    cookieOptions: { secure: process.env.NODE_ENV === 'production', httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 12 },
  })
}

const isHub = (u: { role: string; center: string; assigned_center: string | null }) =>
  (u.assigned_center ?? u.center) === '자재센터' && u.role !== 'guest'

// 자재센터 직원(승인됨) 목록 — PIN 통과 후에만 내려줌
export async function hubStaff(): Promise<{ id: string; name: string }[]> {
  const { data } = await supabase.from('users').select('id, name, role, center, assigned_center').eq('is_approved', true)
  return (data ?? []).filter(isHub).map(u => ({ id: u.id, name: u.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
}

// 박스 화면 작업자: 로그인(관리자/자재센터) 우선, 없으면 PIN 세션의 직원 — 매번 DB로 자격 재확인
export async function boxActor(): Promise<{ id: string; name: string; viaLogin?: boolean } | null> {
  const u = (await getSession()).user
  if (u && (u.role === 'admin' || isHub(u))) return { id: u.id, name: u.name, viaLogin: true }
  const userId = (await getQrSession()).userId
  if (!userId) return null
  const { data } = await supabase.from('users')
    .select('id, name, role, center, assigned_center, is_approved').eq('id', userId).single()
  return data?.is_approved && isHub(data) ? { id: data.id, name: data.name } : null
}

// PIN 무차별 대입 방지 — IP당 5회 실패 15분 잠금, 전체 10분간 20회 실패 시 10분 잠금
// ponytail: 서버 인스턴스 메모리 기준. 인스턴스가 늘거나 공격이 보이면 DB 카운터로 교체
const fails = new Map<string, { n: number; until: number }>()
let all = { n: 0, since: 0, until: 0 }

export function checkPin(pin: unknown, ip: string): 'ok' | 'wrong' | 'locked' | 'unset' {
  const expected = process.env.QR_PIN
  if (!expected || !/^\d{4}$/.test(expected)) return 'unset'
  const now = Date.now()
  const f = fails.get(ip)
  if ((f && f.until > now) || all.until > now) return 'locked'

  const a = Buffer.from(String(pin ?? '')), b = Buffer.from(expected)
  if (a.length === b.length && timingSafeEqual(a, b)) { fails.delete(ip); return 'ok' }

  const n = (f?.n ?? 0) + 1
  fails.set(ip, n >= 5 ? { n: 0, until: now + 15 * 60_000 } : { n, until: 0 })
  if (now - all.since > 10 * 60_000) all = { n: 0, since: now, until: 0 }
  if (++all.n >= 20) all.until = now + 10 * 60_000
  return 'wrong'
}
