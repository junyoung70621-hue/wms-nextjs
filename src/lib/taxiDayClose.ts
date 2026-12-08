// 택시 업무마감 — 고객사 전산 '이동출고현황' 엑셀 → 입고/출고 표 + 특이사항 메일. 순수 함수만 (DB·메일은 /api/taxi/day-close)
//   흐름 순서: 대리점→수리센터(불량입고) → 수리센터→수리센터(양품화) → 수리센터→센터(수리완료) → 센터→대리점(출고) → 대리점→운수사(사용)
//   서울 = A·B·C조 코스 대리점 + 에스티에이파트너스, 그 밖의 대리점은 전부 지방 (입고는 엑셀에 대리점이 비어 기사 앱 회수 기록의 대리점)
//   비고(맨 끝 열, 직접 적음): 해지·사용중 → 해지 단말기 / 예비품·예상 → 예비품 불량 예상 / 대폐차 → 대폐차 / 지방 → 지방 / 그 밖의 글 → 특이사항
//   수기 입고(manualRows): 실물은 들어왔지만 전산상 사용중이라 이동 처리가 안 돼 엑셀에 없는 단말기 → 입고 '사용중 (전산 미이동)' 줄

export const STAGES = [
  ['택시대리점', '택시수리센터'], ['택시수리센터', '택시수리센터'], ['택시수리센터', '택시센터'],
  ['택시센터', '택시대리점'], ['택시대리점', '택시운수사'],
] as const
const IN = 0, OUT = 3

export interface MoveRow { cells: string[]; at: string; trcn: string; model: string; from: string; to: string; dealer: string; note: string; stage: number; i: number; manual?: boolean }
export interface Ctx {
  isSeoul: (dealer: string) => boolean          // A·B·C조 코스 대리점인가 (에스티에이파트너스는 isSta 로 따로)
  pickupDealer: Map<string, string>             // 기사 앱 회수 기록: 단말기 → 대리점
  swaps: Set<string>                            // 기사 앱 대폐차 번호
}
export type Line = { label: string; T300: number; T600: number; system: string }

const KEY = /해지|사용중|예비품|예상|대폐차|지방/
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

/** 수기 입고 행 (엑셀 양식 그대로, 첨부에도 들어감). model 은 번호로 분류한 기종 */
export function manualRows(header: string[], items: { trcn: string; model: string }[], date: string, start: number): MoveRow[] {
  const col = (n: string) => header.findIndex(x => x.replace(/\s/g, '') === n.replace(/\s/g, ''))
  const note = '전산 미이동 (사용중) — 수기 입력'
  return items.map(({ trcn, model }, k) => {
    const cells = header.map(() => '')
    const put = (n: string, v: string) => { const c = col(n); if (c >= 0) cells[c] = v }
    put('구분', '수기'); put('이동일자', date); put('단말기ID', trcn); put('장비모델명', model)
    put('이동전 창고', '택시운수사'); put('이동후 창고', '택시수리센터'); put('비고', note)
    return { cells, at: date, trcn, model, from: '택시운수사', to: '택시수리센터', dealer: '', note, stage: IN, i: start + k, manual: true }
  })
}

/** 일자 → 흐름 순서 → 시각 → 원래 순서 */
export const sortRows = (rows: MoveRow[]) => [...rows].sort((a, b) =>
  a.at.slice(0, 10).localeCompare(b.at.slice(0, 10)) || a.stage - b.stage || a.at.localeCompare(b.at) || a.i - b.i)

const dev = (r: MoveRow): 'T300' | 'T600' | null => /T300/i.test(r.model) ? 'T300' : /T600/i.test(r.model) ? 'T600' : null

export function summarize(rows: MoveRow[], c: Ctx) {
  const table = (labels: string[], system: string, pick: (r: MoveRow) => string, src: MoveRow[]) => {
    const lines: Line[] = labels.map(label => ({ label, T300: 0, T600: 0, system: /전산 미이동/.test(label) ? '택시운수사, 사용중' : system }))
    for (const r of src) { const d = dev(r); if (d) lines.find(l => l.label === pick(r))![d]++ }
    return lines
  }
  const ins = rows.filter(r => r.stage === IN), outs = rows.filter(r => r.stage === OUT)
  const inLines = table(['대리점 불량', '예비품 불량 예상', '해지 단말기', '사용중 (전산 미이동)', '지방', '지방 (해지 단말기)', '지방 사용중 (전산 미이동)'], '택시수리센터, 불량', r => {
    const p = c.pickupDealer.get(r.trcn)
    const local = /지방/.test(r.note) || (!!p && !isSta(p) && !c.isSeoul(p))   // 대리점을 모르면 서울(대리점 불량)
    if (r.manual) return local ? '지방 사용중 (전산 미이동)' : '사용중 (전산 미이동)'
    if (/예비품|예상/.test(r.note)) return '예비품 불량 예상'
    const term = /해지|사용중/.test(r.note)
    return local ? (term ? '지방 (해지 단말기)' : '지방') : term ? '해지 단말기' : '대리점 불량'
  }, ins).filter(l => !/전산 미이동/.test(l.label) || l.T300 + l.T600 > 0)   // 수기 입고 줄은 있을 때만
  const outLines = table(['대리점 분배', '대폐차', '지방', '에스티에이파트너스'], '택시대리점, 양품', r =>
    isSta(r.dealer) ? '에스티에이파트너스' : c.swaps.has(r.trcn) || /대폐차/.test(r.note) ? '대폐차' : c.isSeoul(r.dealer) && !/지방/.test(r.note) ? '대리점 분배' : '지방', outs)
  // 출고 지방으로 센 대리점 (이름 표기가 달라 잘못 들어간 서울 대리점을 미리보기에서 보이게)
  const localDealers = [...new Set(outs.filter(r => !isSta(r.dealer) && !c.isSeoul(r.dealer)).map(r => r.dealer || '(대리점 없음)'))]
  // 입고인데 기사 앱 회수 기록이 없어 대리점을 모르는 것 (서울로 셈. 지방이면 비고에 '지방')
  const unknownIn = ins.filter(r => !r.manual && !c.pickupDealer.has(r.trcn) && !/지방/.test(r.note)).length

  // 특이사항: 키워드가 아닌 비고 → 같은 글끼리 묶어 한 줄
  const groups = new Map<string, { pre: string; note: string; ids: string[] }>()
  for (const r of sortRows(rows)) {
    if (!r.note || KEY.test(r.note)) continue
    const pre = r.stage === IN ? '입고 단말기 중, ' : r.stage === OUT ? '출고 단말기 중, ' : ''
    const g = groups.get(pre + '|' + r.note) ?? { pre, note: r.note, ids: [] }
    g.ids.push(r.trcn); groups.set(pre + '|' + r.note, g)
  }
  const remarks = [...groups.values()].map(g => `${g.pre}${g.ids.map(x => `'${x}'`).join(', ')} 단말기 ${g.ids.length}대 ${g.note}`)
  const manual = ins.filter(r => r.manual).map(r => r.trcn)
  if (manual.length) remarks.unshift(`입고 단말기 중, ${manual.map(x => `'${x}'`).join(', ')} 단말기 ${manual.length}대 전산상 사용중으로 이동 처리 불가 (실물 입고, 엑셀에 수기 추가)`)

  const total = (ls: Line[]) => ({ T300: ls.reduce((s, l) => s + l.T300, 0), T600: ls.reduce((s, l) => s + l.T600, 0) })
  const days = [...new Set(rows.map(r => r.at.slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort()
  const date = days.at(-1) ?? ''
  const label = days.length > 1 ? `${days[0]} ~ ${date}` : date     // 여러 날이 든 파일이면 표 머리에 기간
  return { date, label, inLines, outLines, inTotal: total(inLines), outTotal: total(outLines), remarks, localDealers, unknownIn }
}
export type DaySummary = ReturnType<typeof summarize>

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** 특이사항 = 비고에서 묶은 것 + 직접 적은 것 */
export const remarksOf = (s: DaySummary, extra: string) => [...s.remarks, ...extra.split('\n').map(x => x.trim()).filter(Boolean)]

/** 메일 본문 — ATEC 테마(딥레드), 메일 프로그램은 <style> 을 무시하므로 전부 인라인 */
export function mailHtml(s: DaySummary, o: { pad: number | null; extra: string; sender: string; file?: string }): string {
  const BRAND = '#D60051', INK = '#111111', MUTED = '#8A949C', LINE = '#E7EAF0', TINT = '#FCEEF3'
  const F = "font-family:'Malgun Gothic','Apple SD Gothic Neo',Arial,sans-serif;"
  const [y = '', m = '', d = ''] = s.date.split('-')
  const when = s.label === s.date ? `${y}년 ${+m}월 ${+d}일` : s.label
  const num = (v: number) => v ? `<span style="color:${INK};">${v}</span>` : `<span style="color:#C4C9CE;">–</span>`
  const cell = (v: string, st = '') => `<td style="padding:9px 12px;border-top:1px solid ${LINE};font-size:13px;white-space:nowrap;${st}">${v}</td>`
  const table = (title: string, sub: string, lines: Line[], tot: { T300: number; T600: number }) => `
    <div style="margin:22px 0 6px;font-size:15px;font-weight:700;color:${INK};">${title} <span style="font-size:12px;font-weight:400;color:${MUTED};">${sub}</span></div>
    <table cellpadding="0" cellspacing="0" role="presentation" style="border-collapse:collapse;width:100%;border:1px solid ${LINE};">
      <tr style="background:${TINT};">
        ${['구분', 'T300', 'T600', '전산 처리'].map((h, i) => `<th style="padding:9px 12px;font-size:12px;font-weight:700;color:${BRAND};text-align:${i === 1 || i === 2 ? 'right' : 'left'};white-space:nowrap;width:${['auto', '72px', '72px', '150px'][i]};">${h}</th>`).join('')}
      </tr>
      ${lines.map((l, i) => `<tr style="background:${i % 2 ? '#FAFBFC' : '#FFFFFF'};">${cell(esc(l.label), `color:${INK};`)}${cell(num(l.T300), 'text-align:right;width:64px;')}${cell(num(l.T600), 'text-align:right;width:64px;')}${cell(esc(l.system), `color:#5A666F;`)}</tr>`).join('')}
      <tr style="background:#F6F6F7;">
        ${cell('<b>합계</b>', `border-top:2px solid ${BRAND};`)}${cell(`<b>${tot.T300}</b>`, `text-align:right;border-top:2px solid ${BRAND};`)}${cell(`<b>${tot.T600}</b>`, `text-align:right;border-top:2px solid ${BRAND};`)}${cell('', `border-top:2px solid ${BRAND};`)}
      </tr>
    </table>`
  const tile = (label: string, big: string, small: string) => `
    <td style="width:33%;padding:12px 14px;border:1px solid ${LINE};background:#FFFFFF;vertical-align:top;">
      <div style="font-size:12px;color:${MUTED};">${label}</div>
      <div style="font-size:24px;font-weight:800;color:${INK};line-height:1.3;">${big}</div>
      <div style="font-size:12px;color:#5A666F;">${small}</div>
    </td>`
  const sumIn = s.inTotal.T300 + s.inTotal.T600, sumOut = s.outTotal.T300 + s.outTotal.T600
  const remarks = remarksOf(s, o.extra)
  return `
  <div style="margin:0;padding:24px 12px;background:#F4F5F7;${F}">
    <div style="max-width:640px;margin:0 auto;background:#FFFFFF;border:1px solid ${LINE};border-radius:14px;overflow:hidden;">
      <div style="height:4px;background:${BRAND};"></div>
      <div style="padding:20px 28px 14px;border-bottom:1px solid #F1F1F0;">
        <div style="font-size:19px;font-weight:800;"><span style="color:${BRAND};">ATEC</span> <span style="color:${INK};">에이텍모빌리티</span></div>
        <div style="margin-top:3px;font-size:12px;color:${MUTED};">자재센터 자동발송 메일</div>
      </div>
      <div style="padding:22px 28px 8px;color:${INK};font-size:14px;line-height:1.7;">
        <div style="font-size:18px;font-weight:700;margin-bottom:12px;">택시 단말기 입출고 현황 <span style="color:${BRAND};">${esc(when)}</span></div>
        <p style="margin:0 0 4px;">안녕하세요. 자재센터 자동발송 메일입니다.</p>
        <p style="margin:0 0 16px;">${esc(when)} 택시 단말기 입출고 수량 및 이슈사항을 아래와 같이 전달 드립니다.</p>
        <table cellpadding="0" cellspacing="0" role="presentation" style="border-collapse:collapse;width:100%;"><tr>
          ${tile('입고', `${sumIn}대`, `T300 ${s.inTotal.T300} / T600 ${s.inTotal.T600}`)}
          ${tile('출고', `${sumOut}대`, `T300 ${s.outTotal.T300} / T600 ${s.outTotal.T600}`)}
          ${tile('패드 입고', o.pad === null ? '–' : `${o.pad}ea`, '전산 입고 기준')}
        </tr></table>
        ${table('입고', '택시대리점 → 택시수리센터', s.inLines, s.inTotal)}
        ${table('출고', '택시센터 → 택시대리점', s.outLines, s.outTotal)}
        ${remarks.length ? `
        <div style="margin:22px 0 4px;padding:12px 16px;background:#FDF5F8;border-left:4px solid ${BRAND};border-radius:6px;">
          <div style="font-size:12px;font-weight:700;color:${BRAND};margin-bottom:4px;">특이사항</div>
          ${remarks.map(r => `<div style="font-size:13px;font-weight:700;color:${INK};">${esc(r)}</div>`).join('')}
        </div>` : ''}
        ${o.file ? `<p style="margin:16px 0 0;font-size:12px;color:#5A666F;">첨부: ${esc(o.file)} (일자·흐름 순 정리, 비고 포함)</p>` : ''}
        <p style="margin:20px 0 0;">문의사항은 자재센터로 문의해 주시기 바랍니다.</p>
        <p style="margin:0;">감사합니다.</p>
        <p style="margin:10px 0 0;color:#5A666F;">자재센터 ${esc(o.sender)}</p>
      </div>
      <div style="padding:14px 28px 20px;border-top:1px solid #F1F1F0;margin-top:16px;">
        <p style="margin:0;color:${MUTED};font-size:12px;">본 메일은 에이텍모빌리티 자재관리 시스템에서 자동 발송되었습니다.</p>
      </div>
    </div>
  </div>`
}
