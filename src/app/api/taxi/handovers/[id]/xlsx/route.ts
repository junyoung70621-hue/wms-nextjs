import { NextResponse } from 'next/server'
import { getSession } from '@/lib/session'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { fetchConfirm, confirmName } from '@/lib/taxiReport'

// 확인서 1건 엑셀 (기사 앱에서 받아 그대로 전달)
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession()
  if (!session.user) return NextResponse.json({ error: '로그인 필요' }, { status: 401 })
  if (session.user.role === 'guest') return NextResponse.json({ error: '권한 없음' }, { status: 403 })
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: '잘못된 id' }, { status: 400 })
  const { data: h } = await getSupabaseAdmin().from('taxi_handovers').select('kind,dealer_name,handover_date').eq('id', id).maybeSingle()
  if (!h) return NextResponse.json({ error: '기록 없음' }, { status: 404 })
  try {
    const buf = await fetchConfirm(id)
    return new Response(buf, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="taxi-confirm.xlsx"; filename*=UTF-8''${encodeURIComponent(confirmName(h) + '.xlsx')}`,
      },
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : '받기 실패' }, { status: 502 })
  }
}
