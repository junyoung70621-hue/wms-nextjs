import { NextResponse } from 'next/server'
import { getSession } from '@/lib/session'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { canEditTemplate, marksKey } from '@/lib/statusCard'

// 현황표 '표시' (북마크): 폰으로 다시 뽑을 자재를 표시해 두고 나중에 PC에서 한꺼번에 인쇄
// PUT {center, add?: number[], remove?: number[], clear?: true} → { ids }
// ponytail: 읽고-고쳐-쓰기라 두 사람이 같은 순간 누르면 한쪽이 덮일 수 있음. 문제 되면 전용 테이블(행 단위)로
const nums = (v: unknown) => (Array.isArray(v) ? v.map(Number).filter(n => Number.isInteger(n) && n > 0) : [])

export async function PUT(request: Request) {
  const u = (await getSession()).user
  const { center, add, remove, clear } = await request.json().catch(() => ({}))
  if (typeof center !== 'string' || !center) return NextResponse.json({ error: '센터 오류' }, { status: 400 })
  if (!canEditTemplate(u, center)) return NextResponse.json({ error: '이 센터 표시 권한이 없습니다' }, { status: 403 })

  const db = getSupabaseAdmin()
  const { data, error: e1 } = await db.from('app_settings').select('value').eq('key', marksKey(center)).maybeSingle()
  if (e1) return NextResponse.json({ error: e1.message }, { status: 500 })
  const set = new Set(clear ? [] : nums(data?.value?.ids))
  nums(add).forEach(id => set.add(id))
  nums(remove).forEach(id => set.delete(id))
  const ids = [...set].slice(0, 3000)

  const { error } = await db.from('app_settings').upsert({
    key: marksKey(center), value: { ids }, updated_by: u!.name, updated_at: new Date().toISOString(),
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ids })
}
