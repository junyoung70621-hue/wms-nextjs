// Teams 알림 — Power Automate 워크플로(HTTP 트리거)로 Adaptive Card 전송
// 자재요청·구매요청 알림 채널 (버스단말 출고 알림은 /api/terminal/teams 의 TEAMS_WEBHOOK_URL 별도)

export type TeamsColor = 'Default' | 'Accent' | 'Good' | 'Warning' | 'Attention'
export type TeamsCell = string | number | { text: string; color?: TeamsColor; bold?: boolean }

type Card = Record<string, unknown>

function textBlock(text: string, extra: Record<string, unknown> = {}): Card {
  return { type: 'TextBlock', text: text === '' ? ' ' : text, wrap: true, ...extra }
}

function tableCell(v: TeamsCell, align: 'Left' | 'Center' | 'Right'): Card {
  const o = typeof v === 'object' ? v : { text: String(v) }
  const tb = textBlock(o.text, { size: 'Small', horizontalAlignment: align })
  if (o.bold) tb.weight = 'Bolder'
  if (o.color) tb.color = o.color
  return { type: 'TableCell', items: [tb] }
}

// ── ATEC 테마 공통 조각 (단말기 요청 카드 기준: 로고 / 큰 제목 / emphasis 블록 / warning 메모 / 푸터) ──

/** 로고는 운영 도메인 고정 — 요청 도메인(localhost·보호된 preview)은 Teams가 못 불러옴. APP_URL로 변경 가능 */
export const ATEC_LOGO_URL = `${process.env.APP_URL || 'https://amwarehouse.vercel.app'}/atec_wordmark.png`

/** 사용자 입력을 카드 마크다운에 넣을 때 — 링크 문법([text](url)) 무력화 */
export function plainText(s: string): string {
  return s.replace(/[[\]\\]/g, '\\$&')
}

export function atecHeader(title: string, subtitle?: string, color?: TeamsColor): Card[] {
  return [
    { type: 'Image', url: ATEC_LOGO_URL, altText: 'ATEC', height: '22px' },
    textBlock(title, { size: 'ExtraLarge', weight: 'Bolder', spacing: 'Small', ...(color && color !== 'Default' ? { color } : {}) }),
    ...(subtitle ? [textBlock(subtitle, { size: 'Medium', isSubtle: true, spacing: 'None' })] : []),
  ]
}

/** 라벨(작게) + 본문(굵게) 메모 블록. 단일 줄바꿈은 Teams 마크다운에서 합쳐지므로 \n → \n\n */
export function atecNote(label: string, text: string): Card {
  return {
    type: 'Container', style: 'warning', spacing: 'Medium',
    items: [textBlock(label, { size: 'Small', isSubtle: true }), textBlock(text.replace(/\r?\n/g, '\n\n'), { size: 'Medium', weight: 'Bolder', spacing: 'None' })],
  }
}

/** 좌: 작성자 / 우: KST 시각 */
export function atecFooter(left: string): Card {
  const now = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
  return {
    type: 'ColumnSet', spacing: 'Medium',
    columns: [
      { type: 'Column', width: 'stretch', items: [textBlock(left, { size: 'Small' })] },
      { type: 'Column', width: 'auto', items: [textBlock(now, { size: 'Small', isSubtle: true })] },
    ],
  }
}

export function atecCard(body: Card[]): Card {
  return { type: 'AdaptiveCard', version: '1.5', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', body }
}

// 요청 알림 카드 (자재요청·구매요청): 로고 + 제목 + 요약 + 항목(FactSet) + 품목표(Table) + 메모 + 푸터
export function buildRequestCard(o: {
  title: string
  subtitle?: string
  color?: TeamsColor
  facts?: [string, string][]
  tableHeaders?: string[]
  tableRows?: TeamsCell[][]
  /** 열 정렬. 기본: 첫 열 Left, 나머지 Center */
  tableAlign?: ('Left' | 'Center' | 'Right')[]
  note?: string
  noteLabel?: string
  footer?: string
}): Card {
  const body: Card[] = atecHeader(o.title, o.subtitle, o.color)
  if (o.facts?.length) {
    body.push({
      type: 'Container', style: 'emphasis', bleed: true, spacing: 'Medium',
      items: [{ type: 'FactSet', facts: o.facts.map(([title, value]) => ({ title, value: value || '-' })) }],
    })
  }
  if (o.tableHeaders?.length && o.tableRows?.length) {
    const align = (i: number) => o.tableAlign?.[i] ?? (i === 0 ? 'Left' : 'Center')
    body.push({
      type: 'Table',
      firstRowAsHeaders: true,
      showGridLines: true,
      spacing: 'Medium',
      columns: o.tableHeaders.map((_, i) => ({ width: i === 0 ? 1 : i === 1 ? 3 : 1 })),
      rows: [
        { type: 'TableRow', style: 'emphasis', cells: o.tableHeaders.map((h, i) => tableCell({ text: h, bold: true }, align(i))) },
        ...o.tableRows.map(r => ({ type: 'TableRow', cells: r.map((c, i) => tableCell(c, align(i))) })),
      ],
    })
  }
  if (o.note) body.push(atecNote(o.noteLabel ?? '메모', o.note))
  body.push(atecFooter(o.footer ?? 'ATEC WMS'))
  return atecCard(body)
}

// 실패해도 요청 처리는 막지 않는다(로그만). 반환값으로 성공 여부만 알림.
// 페이로드는 Teams Workflows 웹훅 표준 형식(type=message, attachments[]) — 2026-10-26 실발송 검증
export async function sendTeamsCard(card: Card): Promise<boolean> {
  const url = process.env.TEAMS_REQUEST_WEBHOOK_URL
  if (!url) { console.warn('[teams] TEAMS_REQUEST_WEBHOOK_URL 미설정 — 알림 생략'); return false }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'message',
        attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: card }],
      }),
    })
    if (!res.ok) console.warn('[teams] 전송 실패', res.status, await res.text().catch(() => ''))
    return res.ok
  } catch (e) {
    console.warn('[teams] 전송 오류', (e as Error).message)
    return false
  }
}
