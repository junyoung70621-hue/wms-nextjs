import { NextResponse } from 'next/server'
import { getSession } from '@/lib/session'
import { supabase } from '@/lib/supabase'
import { isMissingTable } from '@/lib/field'
import { canEditTemplate, normalizeTemplate, TEMPLATE_DB_MSG } from '@/lib/statusCard'

// PUT {center, settings}: 센터 현황표 카드 양식 저장 (관리자·자재파트 = 전 센터, 그 외 = 본인 센터)
export async function PUT(request: Request) {
  const u = (await getSession()).user
  const { center, settings } = await request.json().catch(() => ({}))
  if (typeof center !== 'string' || !center) return NextResponse.json({ error: '센터 오류' }, { status: 400 })
  if (!canEditTemplate(u, center)) return NextResponse.json({ error: '이 센터 양식을 수정할 권한이 없습니다' }, { status: 403 })

  const { error } = await supabase.from('status_card_template').upsert({
    center, settings: normalizeTemplate(settings), updated_by: u!.name, updated_at: new Date().toISOString(),
  })
  if (error) return NextResponse.json({ error: isMissingTable(error) ? TEMPLATE_DB_MSG : error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
