import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { requireTaxiUser } from '@/lib/taxiAuth'

type CD = { dealer_id: string; sort_order: number; std_t600: number | null; std_t300: number | null; std_modem: number | null }

// ── 코스 목록: [{ id, driver_id, code, label, dealers:[{dealer_id, sort_order, std_*}] }] ─
export async function GET() {
  const a = await requireTaxiUser(false); if (a.res) return a.res
  const { data, error } = await getSupabaseAdmin().from('taxi_courses')
    .select('id,driver_id,code,label,taxi_course_dealers(dealer_id,sort_order,std_t600,std_t300,std_modem)')
    .order('code')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({
    data: (data ?? []).map(({ taxi_course_dealers, ...c }) => ({
      ...c, dealers: ((taxi_course_dealers ?? []) as CD[]).sort((x, y) => x.sort_order - y.sort_order),
    })),
  })
}

// ── 코스 저장(통째 교체) ─ body: { driver_id, code:'A'|'B'|'C', label?, dealers:[{dealer_id, std_t600?, std_t300?, std_modem?}] }
//   배열 순서 = 방문 순서
export async function PUT(request: Request) {
  const a = await requireTaxiUser(true); if (a.res) return a.res
  const b = await request.json()
  const code = String(b.code ?? '')
  if (!b.driver_id || !['A', 'B', 'C'].includes(code)) return NextResponse.json({ error: 'driver_id / code(A·B·C) 필요' }, { status: 400 })
  const rows: { dealer_id: string; std_t600?: unknown; std_t300?: unknown; std_modem?: unknown }[] = Array.isArray(b.dealers) ? b.dealers : []
  if (new Set(rows.map(r => r.dealer_id)).size !== rows.length) return NextResponse.json({ error: '같은 대리점이 중복되었습니다' }, { status: 400 })
  const num = (v: unknown) => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Math.trunc(Number(v)))

  const db = getSupabaseAdmin()
  const { data: course, error: e1 } = await db.from('taxi_courses')
    .upsert({ driver_id: b.driver_id, code, label: String(b.label ?? '').trim() }, { onConflict: 'driver_id,code' })
    .select('id').single()
  if (e1 || !course) return NextResponse.json({ error: e1?.message ?? '코스 저장 실패' }, { status: 500 })

  // ponytail: delete→insert 2단계 (비원자적). 관리자 1명이 가끔 편집하는 화면이라 충분, 동시 편집이 생기면 RPC 로
  const { error: e2 } = await db.from('taxi_course_dealers').delete().eq('course_id', course.id)
  if (e2) return NextResponse.json({ error: e2.message }, { status: 500 })
  if (rows.length) {
    const { error: e3 } = await db.from('taxi_course_dealers').insert(rows.map((r, i) => ({
      course_id: course.id, dealer_id: r.dealer_id, sort_order: i + 1,
      std_t600: num(r.std_t600), std_t300: num(r.std_t300), std_modem: num(r.std_modem),
    })))
    if (e3) return NextResponse.json({ error: e3.message }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
