import { NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { requireTaxiUser } from '@/lib/taxiAuth'
import { all } from '@/lib/taxiReport'
import { sendMail } from '@/lib/email'
import { parseRows, sortRows, summarize, mailHtml } from '@/lib/taxiDayClose'

// 업무마감: 이동출고현황 엑셀(+비고 열) → 입고/출고 표·특이사항 메일 (정리한 엑셀 첨부)
// form: file, action=preview|send, pad(패드 입고 수량, 빈칸이면 표시 안 함), extra(특이사항 직접)
// 받는 사람: TAXI_CLOSE_MAIL_TO (쉼표로 여러 명). 없으면 테스트용 기본값
const MAIL_TO = (process.env.TAXI_CLOSE_MAIL_TO || 'jy_kim@atecmobility.com').split(',').map(s => s.trim()).filter(Boolean)
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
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
  const html = mailHtml(s, { pad, extra, sender: a.user.name })
  const action = String(form?.get('action') ?? 'preview')
  if (action !== 'send') return NextResponse.json({ html, summary: s, rows: parsed.rows.length, to: MAIL_TO })

  // 첨부: 일자 → 흐름 순으로 정리 + 비고 열 (No 는 다시 매김)
  const out = new ExcelJS.Workbook()
  const sh = out.addWorksheet('Export')
  sh.addRow(parsed.header).font = { bold: true }
  const noCol = parsed.header.indexOf('No')
  sortRows(parsed.rows).forEach((r, i) => sh.addRow(r.cells.map((c, k) => (k === noCol ? i + 1 : c))))
  sh.columns.forEach((c, k) => { c.width = k === 2 || k === 13 ? 20 : Math.max(8, parsed.header[k].length * 2 + 4) })
  sh.views = [{ state: 'frozen', ySplit: 1 }]
  const [, m, d] = s.date.split('-')
  const ymd = s.date.slice(2).replace(/-/g, '')
  try {
    await sendMail(MAIL_TO, `택시 단말기 입출고 현황 (${m}월 ${d}일)`, html,
      [{ filename: `이동출고현황_${ymd}.xlsx`, content: Buffer.from(await out.xlsx.writeBuffer()) }])
  } catch (e) { return bad(`메일 발송 실패: ${(e as Error).message}`, 502) }
  return NextResponse.json({ ok: true, to: MAIL_TO })
}
