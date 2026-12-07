// 택시 업무마감 — 고객사 전산 '이동출고현황' 엑셀 → 입고/출고 표 + 특이사항 메일. 순수 함수만 (DB·메일은 /api/taxi/day-close)
//   흐름 순서: 대리점→수리센터(불량입고) → 수리센터→수리센터(양품화) → 수리센터→센터(수리완료) → 센터→대리점(출고) → 대리점→운수사(사용)
//   서울 = A·B·C조 코스 대리점 + 에스티에이파트너스, 그 밖의 대리점은 전부 지방 (입고는 엑셀에 대리점이 비어 기사 앱 회수 기록의 대리점)
//   비고(맨 끝 열, 직접 적음): 해지·사용중 → 해지 단말기 / 예비품 → 예비품 불량 예상 / 대폐차 → 대폐차 / 지방 → 지방 / 그 밖의 글 → 특이사항

export const STAGES = [
  ['택시대리점', '택시수리센터'], ['택시수리센터', '택시수리센터'], ['택시수리센터', '택시센터'],
  ['택시센터', '택시대리점'], ['택시대리점', '택시운수사'],
] as const
const IN = 0, OUT = 3

export interface MoveRow { cells: string[]; at: string; trcn: string; model: string; from: string; to: string; dealer: string; note: string; stage: number; i: number }
export interface Ctx {
  isSeoul: (dealer: string) => boolean          // A·B·C조 코스 대리점인가 (에스티에이파트너스는 isSta 로 따로)
  pickupDealer: Map<string, string>             // 기사 앱 회수 기록: 단말기 → 대리점
  swaps: Set<string>                            // 기사 앱 대폐차 번호
}
export type Line = { label: string; T300: number; T600: number; system: string }

const KEY = /해지|사용중|예비품|대폐차|지방/
export const isSta = (d: string) => /STA|에스티에이/i.test(d)
const norm = (s: unknown) => String(s ?? '').trim()

/** 시트(헤더 포함 2차원 배열) → 행. 헤더는 '단말기ID' 가 있는 줄, 비고는 '비고' 열(없으면 표준 16열 바로 뒤 17번째 열) */
export function parseRows(aoa: unknown[][]): { header: string[]; rows: MoveRow[] } {
  const h = aoa.slice(0, 10).findIndex(r => r.some(c => norm(c) === '단말기ID'))
  if (h < 0) throw new Error("'단말기ID' 열이 있는 이동출고현황 엑셀이 아닙니다")
  const header = aoa[h].map(norm)
  const col = (n: string) => header.findIndex(x => x.replace(/\s/g, '') === n.replace(/\s/g, ''))
  const [at, id, model, from, to, dealer] = ['이동일자', '단말기ID', '장비모델명', '이동전 창고', '이동후 창고', 'AS대리점'].map(col)
  let bi = col('비고')
  if (bi < 0) { bi = 16; while (header.length <= bi) header.push(''); header[bi] ||= '비고' }
  while (header.length > bi + 1 && !header.at(-1)) header.pop()   // 뒤쪽 빈 열은 버림
  const rows: MoveRow[] = []
  for (const r of aoa.slice(h + 1)) {
    const cells = header.map((_, k) => norm(r[k]))
    const trcn = cells[id]
    if (!trcn) continue
    const f = cells[from], t = cells[to]
    const s = STAGES.findIndex(([a, b]) => a === f && b === t)
    rows.push({ cells, at: cells[at], trcn, model: cells[model], from: f, to: t, dealer: cells[dealer], note: cells[bi], stage: s < 0 ? STAGES.length : s, i: rows.length })
  }
  return { header, rows }
}

/** 일자 → 흐름 순서 → 시각 → 원래 순서 */
export const sortRows = (rows: MoveRow[]) => [...rows].sort((a, b) =>
  a.at.slice(0, 10).localeCompare(b.at.slice(0, 10)) || a.stage - b.stage || a.at.localeCompare(b.at) || a.i - b.i)

const dev = (r: MoveRow): 'T300' | 'T600' | null => /T300/i.test(r.model) ? 'T300' : /T600/i.test(r.model) ? 'T600' : null

export function summarize(rows: MoveRow[], c: Ctx) {
  const table = (labels: string[], system: string, pick: (r: MoveRow) => string, src: MoveRow[]) => {
    const lines: Line[] = labels.map(label => ({ label, T300: 0, T600: 0, system }))
    for (const r of src) { const d = dev(r); if (d) lines.find(l => l.label === pick(r))![d]++ }
    return lines
  }
  const ins = rows.filter(r => r.stage === IN), outs = rows.filter(r => r.stage === OUT)
  const inLines = table(['대리점 불량', '예비품 불량 예상', '해지 단말기', '지방', '지방 (해지 단말기)'], '택시수리센터, 불량', r => {
    if (/예비품/.test(r.note)) return '예비품 불량 예상'
    const p = c.pickupDealer.get(r.trcn)
    const local = /지방/.test(r.note) || (!!p && !isSta(p) && !c.isSeoul(p))   // 대리점을 모르면 서울(대리점 불량)
    const term = /해지|사용중/.test(r.note)
    return local ? (term ? '지방 (해지 단말기)' : '지방') : term ? '해지 단말기' : '대리점 불량'
  }, ins)
  const outLines = table(['대리점 분배', '대폐차', '지방', '에스티에이파트너스'], '택시대리점, 양품', r =>
    isSta(r.dealer) ? '에스티에이파트너스' : c.swaps.has(r.trcn) || /대폐차/.test(r.note) ? '대폐차' : c.isSeoul(r.dealer) && !/지방/.test(r.note) ? '대리점 분배' : '지방', outs)
  // 출고 지방으로 센 대리점 (이름 표기가 달라 잘못 들어간 서울 대리점을 미리보기에서 보이게)
  const localDealers = [...new Set(outs.filter(r => !isSta(r.dealer) && !c.isSeoul(r.dealer)).map(r => r.dealer || '(대리점 없음)'))]
  // 입고인데 기사 앱 회수 기록이 없어 대리점을 모르는 것 (서울로 셈. 지방이면 비고에 '지방')
  const unknownIn = ins.filter(r => !c.pickupDealer.has(r.trcn) && !/지방/.test(r.note)).length

  // 특이사항: 키워드가 아닌 비고 → 같은 글끼리 묶어 한 줄
  const groups = new Map<string, { pre: string; note: string; ids: string[] }>()
  for (const r of sortRows(rows)) {
    if (!r.note || KEY.test(r.note)) continue
    const pre = r.stage === IN ? '입고 단말기 중, ' : r.stage === OUT ? '출고 단말기 중, ' : ''
    const g = groups.get(pre + '|' + r.note) ?? { pre, note: r.note, ids: [] }
    g.ids.push(r.trcn); groups.set(pre + '|' + r.note, g)
  }
  const remarks = [...groups.values()].map(g => `${g.pre}${g.ids.map(x => `'${x}'`).join(', ')} 단말기 ${g.ids.length}대 ${g.note}`)

  const total = (ls: Line[]) => ({ T300: ls.reduce((s, l) => s + l.T300, 0), T600: ls.reduce((s, l) => s + l.T600, 0) })
  const days = [...new Set(rows.map(r => r.at.slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort()
  const date = days.at(-1) ?? ''
  const label = days.length > 1 ? `${days[0]} ~ ${date}` : date     // 여러 날이 든 파일이면 표 머리에 기간
  return { date, label, inLines, outLines, inTotal: total(inLines), outTotal: total(outLines), remarks, localDealers, unknownIn }
}
export type DaySummary = ReturnType<typeof summarize>

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** 메일 본문 (메일 프로그램은 <style> 을 무시 → 전부 인라인). 지금까지 손으로 보내던 양식 그대로 */
export function mailHtml(s: DaySummary, o: { pad: number | null; extra: string; sender: string }): string {
  const [y = '', m = '', d = ''] = s.date.split('-')
  const B = 'border:1px solid #000;', G = 'background:#D0CECE;', F = "font-family:'Malgun Gothic',sans-serif;font-size:14px;"
  const td = (v: string, st = '', attr = '') => `<td${attr} style="${B}padding:6px 10px;white-space:nowrap;${st}">${v}</td>`
  const n = (v: number) => td(v ? String(v) : '-', 'text-align:right;')
  const table = (title: string, lines: Line[], tot: { T300: number; T600: number }, totNote: string) => `
    <table cellpadding="0" cellspacing="0" style="border-collapse:collapse;${F}">
      <tr>${td(`<b>${s.label}</b>`, `${G}text-align:center;width:180px;`, ' rowspan="2"')}${td(`<b>${title}</b>`, `${G}text-align:center;`, ' colspan="3"')}</tr>
      <tr>${td('<b>T300</b>', `${G}text-align:center;width:80px;`)}${td('<b>T600</b>', `${G}text-align:center;width:80px;`)}${td('<b>전산 처리</b>', `${G}text-align:center;width:170px;`)}</tr>
      ${lines.map(l => `<tr>${td(esc(l.label), 'text-align:center;')}${n(l.T300)}${n(l.T600)}${td(esc(l.system), 'text-align:center;')}</tr>`).join('')}
      <tr>${td('<b>총합</b>', `${G}text-align:center;height:34px;`)}${td(`<b>${tot.T300}</b>`, `${G}text-align:right;`)}${td(`<b>${tot.T600}</b>`, `${G}text-align:right;`)}${td(totNote ? `<b>${esc(totNote)}</b>` : '', totNote ? 'background:#FFE699;text-align:center;' : G)}</tr>
    </table>`
  const remarks = [...s.remarks, ...o.extra.split('\n').map(x => x.trim()).filter(Boolean)]
  return `<div style="${F}color:#000;">
    <p>${y.slice(2)}년 ${m}월 ${d}일 택시 단말기 입출고 수량 및 이슈사항 아래와 같이 전달 드립니다.</p><br>
    <p>감사합니다.</p><br>
    <p>-${esc(o.sender)} 드림-</p><br>
    <table cellpadding="0" cellspacing="0"><tr>
      <td style="vertical-align:top;padding-right:48px;">${table('입고', s.inLines, s.inTotal, o.pad === null ? '' : `패드 : ${o.pad}ea 입고`)}</td>
      <td style="vertical-align:top;">${table('출고', s.outLines, s.outTotal, '')}</td>
    </tr></table><br>
    ${remarks.map(r => `<p style="color:#E00000;font-weight:bold;text-decoration:underline;">* ${esc(r)}</p>`).join('')}
  </div>`
}
