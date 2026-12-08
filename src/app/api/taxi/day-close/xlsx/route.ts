import { NextResponse } from 'next/server'
import { getSession } from '@/lib/session'
import { dayCloseUrl, sheetGrid } from '@/lib/taxiReport'

// 기사 하루치 업무 마감 엑셀 (자재물류현황 + 마감내역) — 기사 앱에서 받아 그대로 전달.  ?driver=<uuid>&date=YYYY-MM-DD
//   &held=12.3 (기사 보유 T600.T300, 재고수량 칸)  &view=grid → 첫 시트(자재물류현황)를 화면용 표(JSON)로
export async function GET(request: Request) {
  const session = await getSession()
  if (!session.user) return NextResponse.json({ error: '로그인 필요' }, { status: 401 })
  if (session.user.role === 'guest') return NextResponse.json({ error: '권한 없음' }, { status: 403 })
  const sp = new URL(request.url).searchParams
  const driver = sp.get('driver') ?? '', date = sp.get('date') ?? '', held = sp.get('held') || '0.0'
  if (!/^[0-9a-f-]{36}$/i.test(driver) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d+\.\d+$/.test(held)) {
    return NextResponse.json({ error: '기사·날짜가 올바르지 않습니다' }, { status: 400 })
  }
  try {
    const r = await fetch(dayCloseUrl(driver, date, held), { signal: AbortSignal.timeout(30_000), cache: 'no-store' })
    if (!r.ok) return NextResponse.json({ error: `마감 엑셀 받기 실패 (${r.status})` }, { status: 502 })
    if (sp.get('view') === 'grid') return NextResponse.json(await sheetGrid(await r.arrayBuffer()))
    return new Response(await r.arrayBuffer(), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': r.headers.get('Content-Disposition') ?? 'attachment; filename="taxi-day.xlsx"',
      },
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : '받기 실패' }, { status: 502 })
  }
}
