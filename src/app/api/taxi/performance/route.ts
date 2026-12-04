import { NextResponse } from 'next/server'
import { getSession } from '@/lib/session'
import { loadPerformance, summarize, performanceXlsx } from '@/lib/taxiReport'

// 실적자료: ?from=&to= (전월20일~당월19일) → 합계 JSON, &format=xlsx → 엑셀 파일
export async function GET(request: Request) {
  const session = await getSession()
  if (!session.user) return NextResponse.json({ error: '로그인 필요' }, { status: 401 })
  if (session.user.role === 'guest') return NextResponse.json({ error: '권한 없음' }, { status: 403 })
  const sp = new URL(request.url).searchParams
  const from = sp.get('from') ?? '', to = sp.get('to') ?? ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    return NextResponse.json({ error: '기간이 올바르지 않습니다' }, { status: 400 })
  }
  try {
    const d = await loadPerformance(from, to)
    if (sp.get('format') !== 'xlsx') return NextResponse.json({ from, to, ...summarize(d) })
    const name = `택시실적자료_${from}_${to}.xlsx`
    return new Response(new Uint8Array(await performanceXlsx(from, to, d)), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="taxi-performance.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
      },
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : '조회 실패' }, { status: 500 })
  }
}
