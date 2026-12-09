import { NextResponse } from 'next/server'
import { getSession } from '@/lib/session'
import { canEditTemplate } from '@/lib/statusCard'
import { updateMarks } from '@/lib/statusCardMarks'

// 현황표 '표시' (PC 인쇄 화면): 카드별 별표 켜기/끄기, 인쇄 후 모두 지우기. QR 화면 표시는 /api/box
// PUT {center, add?: number[], remove?: number[], clear?: true} → { notes }
const nums = (v: unknown) => (Array.isArray(v) ? v.map(Number).filter(n => Number.isInteger(n) && n > 0) : [])

export async function PUT(request: Request) {
  const u = (await getSession()).user
  const { center, add, remove, clear } = await request.json().catch(() => ({}))
  if (typeof center !== 'string' || !center) return NextResponse.json({ error: '센터 오류' }, { status: 400 })
  if (!canEditTemplate(u, center)) return NextResponse.json({ error: '이 센터 표시 권한이 없습니다' }, { status: 403 })

  try {
    const notes = await updateMarks(center, u!.name, m => {
      if (clear) for (const k of Object.keys(m)) delete m[k]
      for (const id of nums(add)) m[id] ??= ''
      for (const id of nums(remove)) delete m[id]
    })
    return NextResponse.json({ notes })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
