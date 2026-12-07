import { NextResponse } from 'next/server'
import { getSession } from '@/lib/session'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { HANDOVER_SELECT } from '@/lib/taxiReport'

// 기사 앱 전달·회수 기록 목록 (납품/불량확인서) ?from=&to= (전달일 기준)
export async function GET(request: Request) {
  const session = await getSession()
  if (!session.user) return NextResponse.json({ error: '로그인 필요' }, { status: 401 })
  if (session.user.role === 'guest') return NextResponse.json({ error: '권한 없음' }, { status: 403 })
  const sp = new URL(request.url).searchParams
  const from = sp.get('from') ?? '', to = sp.get('to') ?? ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return NextResponse.json({ error: '기간이 올바르지 않습니다' }, { status: 400 })
  }
  // ponytail: 한 번에 2000건까지 (기간을 좁히면 됨). 더 필요하면 나눠 받기
  const { data, error } = await getSupabaseAdmin().from('taxi_handovers').select(HANDOVER_SELECT)
    .neq('status', 'void').gte('handover_date', from).lte('handover_date', to).order('signed_at', { ascending: false }).limit(2000)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ data: data ?? [] })
}
