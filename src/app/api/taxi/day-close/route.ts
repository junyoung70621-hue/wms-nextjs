import { NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { requireTaxiUser } from '@/lib/taxiAuth'
import { all } from '@/lib/taxiReport'
import { sendMail } from '@/lib/email'
import { sendTeamsCard, atecCard, atecHeader, atecNote, atecFooter, plainText } from '@/lib/teams'
import { parseRows, sortRows, summarize, mailHtml, remarksOf, manualRows, type DaySummary, type Line } from '@/lib/taxiDayClose'
import { classifyTaxi, normalizeTrcnId } from '@/lib/taxiTracking'

// 업무마감: 이동출고현황 엑셀(+비고 열) → 입고/출고 표·특이사항 메일 (정리한 엑셀 첨부)
// form: file, action=preview|send, pad(패드 입고 수량, 빈칸이면 표시 안 함), extra(특이사항 직접)
// 받는 사람: 화면에서 고쳐 app_settings('taxi_day_close') 에 저장 (GET 읽기 / PUT 저장). 저장 전엔 기본값
//   발송 때는 화면에 지금 있는 목록(form to)으로 보냄 → 그날만 바꿔 보내기도 됨
const DEFAULT_TO = (process.env.TAXI_CLOSE_MAIL_TO || 'jy_kim@atecmobility.com').split(',').map(s => s.trim()).filter(Boolean)
const SETTING = 'taxi_day_close'
const NEED_DB = 'DB 설정이 필요합니다 (db_migrations/app_settings.sql 실행)'
const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
/** 받는 사람 목록 검사 (중복 제거, 30명까지). 잘못된 주소가 있으면 그 주소를 알려 줌 */
function recipients(v: unknown): string[] | string {
  const list = [...new Set((Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/)).map(x => String(x).trim()).filter(Boolean))]
  const wrong = list.find(x => !EMAIL.test(x))
  if (wrong) return `메일 주소가 올바르지 않습니다: ${wrong.slice(0, 60)}`
  if (!list.length) return '받는 사람을 한 명 이상 넣어 주세요'
  return list.length > 30 ? '받는 사람은 30명까지입니다' : list
}

export async function GET() {
  const a = await requireTaxiUser(true); if (a.res) return a.res
  const { data, error } = await getSupabaseAdmin().from('app_settings').select('value,updated_by,updated_at').eq('key', SETTING).maybeSingle()
  const saved = data?.value?.to
  return NextResponse.json({
    to: Array.isArray(saved) && saved.length ? saved : DEFAULT_TO, saved: !!data, ready: !error,
    updated: data ? `${data.updated_by ?? ''} ${String(data.updated_at).slice(0, 16).replace('T', ' ')}`.trim() : null,
  })
}

export async function PUT(request: Request) {
  const a = await requireTaxiUser(true); if (a.res) return a.res
  const b = await request.json().catch(() => ({}))
  const to = recipients(b.to)
  if (typeof to === 'string') return bad(to)
  const { error } = await getSupabaseAdmin().from('app_settings')
    .upsert({ key: SETTING, value: { to }, updated_by: a.user.name, updated_at: new Date().toISOString() })
  if (error) return bad(/app_settings/.test(error.message) ? NEED_DB : error.message, 500)
  return NextResponse.json({ ok: true, to })
}

/** 팀즈 카드 (ATEC 테마) — 메일과 같은 표·특이사항. 채널: TAXI_TEAMS_WEBHOOK_URL */
function teamsCard(s: DaySummary, o: { pad: number | null; extra: string; sender: string; to: string[] }) {
  const t = (text: string, extra: object = {}) => ({ type: 'TextBlock', text, wrap: true, size: 'Small', ...extra })
  const row = (cells: string[], head = false) => ({
    type: 'TableRow', ...(head ? { style: 'emphasis' } : {}),
    cells: cells.map((c, i) => ({ type: 'TableCell', items: [t(c, { horizontalAlignment: i === 1 || i === 2 ? 'Right' : 'Left', ...(head ? { weight: 'Bolder' } : {}) })] })),
  })
  const table = (title: string, lines: Line[], tot: { T300: number; T600: number }) => [
    t(title, { size: 'Medium', weight: 'Bolder', spacing: 'Large' }),
    { type: 'Table', firstRowAsHeaders: true, showGridLines: true, spacing: 'Small',
      columns: [{ width: 3 }, { width: 1 }, { width: 1 }, { width: 3 }],
      rows: [row(['구분', 'T300', 'T600', '전산 처리'], true),
        ...lines.map(l => row([l.label, l.T300 ? String(l.T300) : '–', l.T600 ? String(l.T600) : '–', l.system])),
        row(['합계', String(tot.T300), String(tot.T600), ''], true)] },
  ]
  const remarks = remarksOf(s, o.extra)
  return atecCard([
    ...atecHeader('택시 단말기 업무마감', `${s.label} 입출고 수량 및 이슈사항`),
    { type: 'Container', style: 'emphasis', bleed: true, spacing: 'Medium', items: [{ type: 'FactSet', facts: [
      { title: '입고', value: `${s.inTotal.T300 + s.inTotal.T600}대 (T300 ${s.inTotal.T300} / T600 ${s.inTotal.T600})` },
      { title: '출고', value: `${s.outTotal.T300 + s.outTotal.T600}대 (T300 ${s.outTotal.T300} / T600 ${s.outTotal.T600})` },
      { title: '패드 입고', value: o.pad === null ? '-' : `${o.pad}ea` },
      { title: '메일', value: `${o.to.join(', ')} 에게 발송 (정리한 엑셀 첨부)` },
    ] }] },
    ...table('입고', s.inLines, s.inTotal),
    ...table('출고', s.outLines, s.outTotal),
    ...(remarks.length ? [atecNote('특이사항', plainText(remarks.join('\n')))] : []),
    atecFooter(`자재센터 ${o.sender}`),
  ])
}
const nm = (s: string) => s.replace(/\s/g, '')

/** 셀 값 → 글자 (날짜 셀은 엑셀에 보이는 그대로) */
function text(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return v.toISOString().slice(0, 19).replace('T', ' ')
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map(t => t.text).join('')
    if ('text' in v) return String(v.text)
    if ('result' in v) return text(v.result as ExcelJS.CellValue)
    return ''
  }
  return String(v)
}

export async function POST(request: Request) {
  const a = await requireTaxiUser(true); if (a.res) return a.res
  const form = await request.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File)) return bad('엑셀 파일을 올려 주세요')
  if (file.size > 4_000_000) return bad('파일이 너무 큽니다 (4MB 이하)')
  const padRaw = String(form?.get('pad') ?? '').trim()
  const pad = padRaw === '' ? null : Number(padRaw)
  if (pad !== null && !(Number.isInteger(pad) && pad >= 0 && pad <= 9999)) return bad('패드 수량은 0 이상 숫자로 넣어 주세요')
  const extra = String(form?.get('extra') ?? '').slice(0, 2000)
  // 수기 입고: 전산상 사용중이라 이동 처리가 안 된 단말기 번호 (줄바꿈·쉼표·공백 구분)
  const inUse = [...new Set(String(form?.get('inuse') ?? '').split(/[\s,;]+/).map(normalizeTrcnId).filter(Boolean))]
  if (inUse.length > 200) return bad('수기 입고 번호는 200개까지 넣을 수 있습니다')
  const wrongNo = inUse.filter(x => classifyTaxi(x) === '미분류')
  if (wrongNo.length) return bad(`T300·T600 번호가 아닙니다: ${wrongNo.join(', ')}`)

  const wb = new ExcelJS.Workbook()
  try { await wb.xlsx.load(await file.arrayBuffer()) } catch { return bad('엑셀(.xlsx) 파일을 읽지 못했습니다') }
  const ws = wb.worksheets[0]
  const aoa: string[][] = []
  ws?.eachRow({ includeEmpty: false }, r => { aoa.push(Array.from({ length: Math.max(ws.columnCount, 17) }, (_, k) => text(r.getCell(k + 1).value))) })
  let parsed
  try { parsed = parseRows(aoa) } catch (e) { return bad((e as Error).message) }
  if (!parsed.rows.length) return bad('엑셀에 단말기 행이 없습니다')
  const date = parsed.rows.map(r => r.at.slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().at(-1)
  if (!date) return bad('이동일자를 읽지 못했습니다')
  const dup = inUse.filter(x => parsed.rows.some(r => r.trcn === x && r.stage === 0))
  if (dup.length) return bad(`엑셀 입고에 이미 있는 번호입니다 (수기 입고에서 빼 주세요): ${dup.join(', ')}`)
  parsed.rows.push(...manualRows(parsed.header, inUse.map(x => ({ trcn: x, model: classifyTaxi(x).startsWith('T600') ? 'T600' : 'T300' })), date, parsed.rows.length))

  // 기사 앱 기록은 엑셀 날짜 기준 120일 안에서
  const db = getSupabaseAdmin()
  const from = new Date(Date.parse(date) - 120 * 86400_000).toISOString().slice(0, 10)
  type H = { kind: string; dealer_name: string; handover_date: string; terminals: { trcn_id: string; swap?: boolean }[] }
  let dealers: { id: string; name: string; aliases: string[] | null }[], course: { dealer_id: string }[], hs: H[]
  try {
    [dealers, course, hs] = await Promise.all([
      all<{ id: string; name: string; aliases: string[] | null }>((x, y) => db.from('taxi_dealers').select('id,name,aliases').range(x, y)),
      all<{ dealer_id: string }>((x, y) => db.from('taxi_course_dealers').select('dealer_id').range(x, y)),
      all<H>((x, y) => db.from('taxi_handovers').select('kind,dealer_name,handover_date,terminals').neq('status', 'void')
        .gte('handover_date', from).order('signed_at').order('id').range(x, y)),
    ])
  } catch (e) { return bad((e as Error).message, 500) }
  // 서울 = A·B·C조 코스에 든 대리점 (이름·별칭). 에스티에이파트너스는 lib 에서 따로. 나머지는 전부 지방
  const inCourse = new Set(course.map(c => c.dealer_id))
  const seoul = new Set(dealers.filter(d => inCourse.has(d.id)).flatMap(d => [d.name, ...(d.aliases ?? [])]).map(nm))
  // 대폐차: 엑셀 날짜 -30일 ~ +3일에 기사 앱으로 전달한 것만 (수리 돌고 다시 나간 같은 번호를 또 세지 않게)
  const day = (n: number) => new Date(Date.parse(date) + n * 86400_000).toISOString().slice(0, 10)
  const pickupDealer = new Map<string, string>(), swaps = new Set<string>()
  for (const h of hs) for (const t of h.terminals ?? []) {
    if (h.kind === 'pickup') pickupDealer.set(t.trcn_id, h.dealer_name)   // signed_at 순 → 마지막 회수가 남음
    else if (t.swap && h.handover_date >= day(-30) && h.handover_date <= day(3)) swaps.add(t.trcn_id)
  }
  const s = summarize(parsed.rows, {
    isSeoul: d => seoul.has(nm(d)), pickupDealer, swaps,
  })
  const fileName = `이동출고현황_${s.date.slice(2).replace(/-/g, '')}.xlsx`
  const html = mailHtml(s, { pad, extra, sender: a.user.name, file: fileName })
  const action = String(form?.get('action') ?? 'preview')
  if (action !== 'send') return NextResponse.json({ html, summary: s, rows: parsed.rows.length })
  const to = recipients(form?.get('to'))
  if (typeof to === 'string') return bad(to)

  // 첨부: 일자 → 흐름 순으로 정리 + 비고 열 (No 는 다시 매김)
  const out = new ExcelJS.Workbook()
  const sh = out.addWorksheet('Export')
  sh.addRow(parsed.header).font = { bold: true }
  const noCol = parsed.header.indexOf('No')
  sortRows(parsed.rows).forEach((r, i) => sh.addRow(r.cells.map((c, k) => (k === noCol ? i + 1 : c))))
  sh.columns.forEach((c, k) => { c.width = k === 2 || k === 13 ? 20 : Math.max(8, parsed.header[k].length * 2 + 4) })
  sh.views = [{ state: 'frozen', ySplit: 1 }]
  const [, m, d] = s.date.split('-')
  try {
    await sendMail(to, `[자재센터] 택시 단말기 입출고 현황 (${m}월 ${d}일)`, html,
      [{ filename: fileName, content: Buffer.from(await out.xlsx.writeBuffer()) }])
  } catch (e) { return bad(`메일 발송 실패: ${(e as Error).message}`, 502) }
  // 팀즈는 메일이 나간 뒤 (실패해도 메일은 이미 감 → 결과만 알려 줌)
  const hook = process.env.TAXI_TEAMS_WEBHOOK_URL
  const teams = hook ? await sendTeamsCard(teamsCard(s, { pad, extra, sender: a.user.name, to }), hook) : null
  return NextResponse.json({ ok: true, to, teams })
}
