import { NextResponse } from 'next/server'
import { getSession } from '@/lib/session'
import { SUB_ORDER, requestableDevices } from '@/lib/terminal'
import { sendTeamsCard } from '@/lib/teams'

const text = (t: string, o: Record<string, unknown> = {}) => ({ type: 'TextBlock', text: t, wrap: true, ...o })

// 라벨(작게) + 값(크게) 세로 블록
function stat(label: string, value: string, color = 'Default') {
  return {
    type: 'Column', width: 'stretch',
    items: [text(label, { size: 'Small', isSubtle: true }), text(value, { size: 'ExtraLarge', weight: 'Bolder', color, spacing: 'None' })],
  }
}

function cell(t: string, o: Record<string, unknown> = {}) {
  return { type: 'TableCell', items: [text(t, { size: 'Medium', ...o })] }
}

// 단말기 요청 카드 — 로고 / 제목 / 센터·건수 강조 블록 / 기종별 종류 표 / 메모 / 요청자·시각
function buildCard(o: { origin: string; center: string; groups: [string, string[]][]; note: string; name: string; now: string }) {
  const count = o.groups.reduce((n, [, s]) => n + s.length, 0)
  return {
    type: 'AdaptiveCard',
    version: '1.5',
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    body: [
      { type: 'Image', url: `${o.origin}/atec_wordmark.png`, altText: 'ATEC', height: '22px' },
      text('버스단말기 요청', { size: 'ExtraLarge', weight: 'Bolder', spacing: 'Small' }),
      text(`${o.center}에서 단말기 ${count}건을 요청했습니다.`, { size: 'Medium', isSubtle: true, spacing: 'None' }),
      {
        type: 'Container', style: 'emphasis', bleed: true, spacing: 'Medium',
        items: [{ type: 'ColumnSet', columns: [stat('요청센터', o.center, 'Attention'), stat('요청 항목', `${o.groups.length}기종 ${count}건`)] }],
      },
      {
        type: 'Table', spacing: 'Medium', showGridLines: true, firstRowAsHeaders: true,
        columns: [{ width: 1 }, { width: 3 }],
        rows: [
          { type: 'TableRow', style: 'emphasis', cells: [cell('기종', { weight: 'Bolder', size: 'Small' }), cell('단말기 종류', { weight: 'Bolder', size: 'Small' })] },
          ...o.groups.map(([d, subs]) => ({ type: 'TableRow', cells: [cell(d, { weight: 'Bolder', color: 'Attention' }), cell(subs.join(', '), { weight: 'Bolder' })] })),
        ],
      },
      ...(o.note ? [{
        type: 'Container', style: 'warning', spacing: 'Medium',
        items: [text('메모', { size: 'Small', isSubtle: true }), text(o.note, { size: 'Medium', weight: 'Bolder', spacing: 'None' })],
      }] : []),
      {
        type: 'ColumnSet', spacing: 'Medium',
        columns: [
          { type: 'Column', width: 'stretch', items: [text(`요청자  ${o.name}`, { size: 'Small' })] },
          { type: 'Column', width: 'auto', items: [text(o.now, { size: 'Small', isSubtle: true })] },
        ],
      },
    ],
  }
}

// 버스단말기 요청 — 본인 센터 기준으로 기종·단말기 종류를 골라 자재센터 요청 채팅방(TEAMS_REQUEST_WEBHOOK_URL)에 카드 발송
export async function POST(request: Request) {
  const session = await getSession()
  if (!session.user || session.user.role === 'guest')
    return NextResponse.json({ error: '로그인 필요' }, { status: 401 })

  const u = session.user
  const center = u.assigned_center ?? u.center
  const body = await request.json()
  const items: Record<string, unknown> = body.items && typeof body.items === 'object' ? body.items : {}
  // 허용 목록 기준으로 정렬·필터 (기종 DEVICE_ORDER 순, 종류 SUB_ORDER 순, 센터별 요청 불가 기종 제외)
  const groups: [string, string[]][] = requestableDevices(center)
    .filter(d => Array.isArray(items[d]))
    .map(d => [d, SUB_ORDER.filter(s => s !== '알 수 없음' && (items[d] as unknown[]).includes(s))] as [string, string[]])
    .filter(([, s]) => s.length)
  if (!groups.length)
    return NextResponse.json({ error: '기종·단말기 종류를 선택하세요.' }, { status: 400 })
  const note = String(body.note ?? '').trim().slice(0, 200)

  const now = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
  // 로고는 요청이 들어온 도메인 기준 (localhost에서는 Teams가 로고를 못 불러옴)
  const card = buildCard({ origin: new URL(request.url).origin, center, groups, note, name: u.name, now })

  if (!(await sendTeamsCard(card)))
    return NextResponse.json({ error: 'Teams 전송 실패 (TEAMS_REQUEST_WEBHOOK_URL 확인)' }, { status: 502 })
  return NextResponse.json({ ok: true })
}
