import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import { NO_WAREHOUSE } from '@/constants/centers'
import RackMapContent, { type QrBox } from './RackMapContent'

type SP = Promise<{ [key: string]: string | string[] | undefined }>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || null

export default async function RackMapPage({ searchParams }: { searchParams: SP }) {
  // 박스 QR 딥링크: /rack-map?rack=10-1&shelf=2&box=5 → 해당 박스 팝업 자동 오픈
  const sp = await searchParams
  const rack = one(sp.rack), box = one(sp.box)
  const qrBox: QrBox | null = rack && box ? { rack, shelf: one(sp.shelf), box, t: one(sp.t) } : null

  const session = await getSession()
  // 비로그인 + 박스 QR → PIN 박스 화면 (자재센터 직원은 로그인 없이 4자리로 수량 변경)
  if (!session.user && qrBox) {
    redirect(`/box?${new URLSearchParams({ rack: qrBox.rack, ...(qrBox.shelf ? { shelf: qrBox.shelf } : {}), box: qrBox.box })}`)
  }
  // 게스트: 지도(빈 데이터)는 보여주고, 클릭은 셸 오버레이가 로그인 팝업으로 가로챈다
  if (!session.user) return <RackMapContent user={null} qrBox={qrBox} />

  const { role } = session.user
  const center = session.user.assigned_center ?? session.user.center
  // 자체 창고가 없는 센터(고객지원사업부)는 자재센터 지도 열람 허용
  const noWarehouseViewer = role !== 'guest' && NO_WAREHOUSE.has(center)
  // 자재센터 직원(일반 포함)은 박스 QR 스캔·수정 주체 → 접근 허용 (수정 권한 canEditItem과 동일)
  const hubStaff = role !== 'guest' && center === '자재센터'
  if (role !== 'admin' && role !== 'materials' && role !== 'manager' && !noWarehouseViewer && !hubStaff) {
    redirect('/dashboard')
  }

  return <RackMapContent user={session.user} qrBox={qrBox} />
}
