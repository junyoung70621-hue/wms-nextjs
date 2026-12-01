import { NextResponse } from 'next/server'
import { getSession } from '@/lib/session'
import { supabase } from '@/lib/supabase'
import {
  TERMINAL_TABLE, buildCenterPivot, TEAMS_NOTIFY_CENTERS, TEAMS_ROUTES,
  type CenterPivot,
} from '@/lib/terminal'
import { atecCard, atecHeader, atecNote, atecFooter, plainText } from '@/lib/teams'

function isJjaeOrAdmin(user: { role: string; center: string; assigned_center: string | null }) {
  const center = user.assigned_center ?? user.center
  return user.role === 'admin' || center === '자재센터'
}

function dateLabel(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${parseInt(m, 10)}월 ${parseInt(d, 10)}일`
}

const text = (t: string, o: Record<string, unknown> = {}) => ({ type: 'TextBlock', text: t === '' ? ' ' : t, wrap: true, ...o })

// 라벨(작게) + 값(크게) 세로 블록
function stat(label: string, value: string, color = 'Default') {
  return {
    type: 'Column', width: 'stretch',
    items: [text(label, { size: 'Small', isSubtle: true }), text(value, { size: 'ExtraLarge', weight: 'Bolder', color, spacing: 'None' })],
  }
}

function cell(t: string | number, o: Record<string, unknown> = {}) {
  return { type: 'TableCell', items: [text(String(t), { size: 'Small', horizontalAlignment: 'Center', ...o })] }
}

// 센터별 출고 현황 카드 — ATEC 테마 (로고 / 제목 / 방향·총출고 강조 블록 / 경유·코멘트 / 표 / 발송자·시각)
function buildTeamsCard(o: {
  pivot: CenterPivot; date: string; uploadedCount: number
  route: string | null; viaIncheon: boolean; departAt: string | null; comment: string; sender: string
}): unknown {
  const { pivot } = o
  const total = pivot.rows.reduce((n, r) => n + r.total, 0)
  return atecCard([
    ...atecHeader('센터별 출고 현황', `${dateLabel(o.date)} 출고분 · ${TEAMS_NOTIFY_CENTERS.length}개 센터 중 ${o.uploadedCount}개 업로드 완료`),
    {
      type: 'Container', style: 'emphasis', bleed: true, spacing: 'Medium',
      items: [{ type: 'ColumnSet', columns: [
        stat('배송 방향', o.route ?? '-', 'Attention'),
        ...(o.departAt ? [stat('출발 시간', o.departAt)] : []),
        stat('총 출고', `${total}대`),
      ] }],
    },
    ...(o.viaIncheon ? [atecNote('경유', '인천센터를 경유하여 배송됩니다.')] : []),
    ...(o.comment ? [atecNote('코멘트', plainText(o.comment))] : []),
    {
      type: 'Table', spacing: 'Medium', showGridLines: true, firstRowAsHeaders: true,
      columns: [{ width: 2 }, ...pivot.centers.map(() => ({ width: 1 }))],
      rows: [
        { type: 'TableRow', style: 'emphasis', cells: [cell('종류', { weight: 'Bolder', horizontalAlignment: 'Left' }), ...pivot.centers.map(c => cell(c, { weight: 'Bolder' }))] },
        ...pivot.rows.map(r => ({
          type: 'TableRow',
          cells: [cell(r.rowKey, { weight: 'Bolder', color: 'Attention', horizontalAlignment: 'Left' }), ...r.cells.map(v => cell(v > 0 ? v : '', v > 0 ? { weight: 'Bolder' } : {}))],
        })),
      ],
    },
    atecFooter(`발송자  ${o.sender}`),
  ])
}

export async function POST(request: Request) {
  const session = await getSession()
  if (!session.user) return NextResponse.json({ error: '로그인 필요' }, { status: 401 })
  if (!isJjaeOrAdmin(session.user))
    return NextResponse.json({ error: '전송 권한 없음' }, { status: 403 })

  const webhookUrl = process.env.TEAMS_WEBHOOK_URL
  if (!webhookUrl)
    return NextResponse.json({ error: 'TEAMS_WEBHOOK_URL이 설정되지 않았습니다.' }, { status: 400 })

  const body = await request.json()
  const date: string = body.date
  const route: string | null = String(body.route ?? '').trim() || null
  const viaIncheon = body.via_incheon === true
  const departAt = String(body.depart_at ?? '').trim() || null
  if (departAt && !/^([01]\d|2[0-3]):[0-5]\d$/.test(departAt)) return NextResponse.json({ error: '잘못된 출발시간' }, { status: 400 })
  const comment = String(body.comment ?? '').trim().slice(0, 500)
  if (!date) return NextResponse.json({ error: '날짜 누락' }, { status: 400 })
  if (route && !TEAMS_ROUTES.includes(route)) return NextResponse.json({ error: '잘못된 배송 방향' }, { status: 400 })

  const { data, error } = await supabase
    .from(TERMINAL_TABLE)
    .select('device_type,sub_type,from_center,to_center')
    .eq('upload_date', date)
    .eq('direction', 'out')
    .limit(10000)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const rows = data ?? []
  const pivot = buildCenterPivot(rows, 'out')
  if (!pivot) return NextResponse.json({ error: '해당 날짜 출고 데이터가 없습니다.' }, { status: 400 })

  // 알림 대상 4개 센터 중 업로드 완료된 센터 수
  const uploadedCenters = new Set(rows.map(r => r.to_center))
  const uploadedCount = TEAMS_NOTIFY_CENTERS.filter(c => uploadedCenters.has(c)).length

  const card = buildTeamsCard({
    pivot, date, uploadedCount, route, viaIncheon, departAt, comment, sender: session.user.name,
  })

  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ card }),
    })
    if (!res.ok) {
      const t = await res.text().catch(() => '')
      return NextResponse.json({ error: `Teams 전송 실패 (${res.status}) ${t}`.trim() }, { status: 502 })
    }
  } catch (e) {
    return NextResponse.json({ error: `Teams 전송 실패: ${(e as Error).message}` }, { status: 502 })
  }

  return NextResponse.json({ ok: true })
}
