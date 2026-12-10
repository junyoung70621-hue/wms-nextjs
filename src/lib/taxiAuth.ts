// 택시 관리 API 공통 권한 판정 — 기존 taxi/* route 의 canWrite() 와 같은 규칙
//   쓰기 = admin 또는 (자재센터 소속 && guest 아님), 읽기 = 로그인 누구나
import { NextResponse } from 'next/server'
import { getSession, type SessionUser } from './session'

export function canWriteTaxi(u: Pick<SessionUser, 'role' | 'center' | 'assigned_center'>): boolean {
  const center = u.assigned_center ?? u.center
  return u.role === 'admin' || (center === '자재센터' && u.role !== 'guest')
}

/** 기사 앱 기록(납품·불량확인서) 삭제 = 관리자 또는 자재센터 자재파트만. 화면(TaxiTerminalContent perms.canDelete)도 같은 규칙 */
export function canDeleteHandover(u: Pick<SessionUser, 'role' | 'center' | 'assigned_center'>): boolean {
  return u.role === 'admin' || (u.role === 'materials' && (u.assigned_center ?? u.center) === '자재센터')
}

/** 로그인(+쓰기 권한) 확인. 실패 시 { res } 를 그대로 반환하면 된다. */
export async function requireTaxiUser(write: boolean): Promise<{ user: SessionUser; res?: undefined } | { user?: undefined; res: NextResponse }> {
  const s = await getSession()
  if (!s.user) return { res: NextResponse.json({ error: '로그인 필요' }, { status: 401 }) }
  if (write && !canWriteTaxi(s.user)) return { res: NextResponse.json({ error: '권한 없음' }, { status: 403 }) }
  return { user: s.user }
}
