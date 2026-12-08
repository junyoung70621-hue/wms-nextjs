// 실행: node --test scripts/taxi-day-close.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseRows, sortRows, summarize, mailHtml, manualRows } from '../src/lib/taxiDayClose.ts'

const H = ['No', '구분', '이동일자', '순번', '수불구분', '단말기ID', '상태', '장비구분', '장비모델명', '이동전 창고', '이동후 창고', 'AS대리점', '차량번호', '입고확정일자', '확인자', '출고자', '비고']
const row = (at, id, model, from, to, dealer = '', note = '') => ['1', '확정', at, '1', '', id, '', '표준형단말기', model, from, to, dealer, '', '', '', '', note]
const T3 = 'KSCC-T300', T6 = 'TMONEY-T600'

test('흐름 분류·정렬·입출고 표·특이사항', () => {
  const aoa = [H,
    row('2026-12-04 17:00:00', '180700001', T3, '택시센터', '택시대리점', 'STA파트너스'),
    row('2026-12-04 18:00:00', '180700002', T3, '택시센터', '택시대리점', '서울미터'),
    row('2026-12-04 18:00:01', '180700003', T3, '택시센터', '택시대리점', '서울미터', '대폐차'),
    row('2026-12-04 18:00:02', '180700004', T3, '택시센터', '택시대리점', '서울미터'),          // 기사 앱 대폐차
    row('2026-12-04 18:00:03', '182100100', T6, '택시센터', '택시대리점', '마산 제일공사'),
    row('2026-12-04 19:00:00', '182150001', T6, '택시대리점', '택시수리센터', '', '택시지원팀 바로 전달 (요청건)'),
    row('2026-12-04 19:00:01', '180700005', T3, '택시대리점', '택시수리센터', '', '택시지원팀 바로 전달 (요청건)'),
    row('2026-12-04 19:00:02', '182150002', T6, '택시대리점', '택시수리센터', '', '해지'),
    row('2026-12-04 19:00:03', '182100200', T6, '택시대리점', '택시수리센터', '', '지방 사용중'), // 비고로 지방(해지)
    row('2026-12-04 19:00:04', '182150003', T6, '택시대리점', '택시수리센터'),                 // 회수 기록: 지방 대리점
    row('2026-12-04 19:00:05', '182150004', T6, '택시대리점', '택시수리센터', '', '예비품'),
    row('2026-12-04 19:00:06', '180700008', T3, '택시대리점', '택시수리센터', '', '예상'),     // '예상'만 적어도 예비품 불량 예상
    row('2026-12-04 16:00:00', '180700006', T3, '택시수리센터', '택시센터'),
    row('2026-12-03 09:00:00', '180700007', T3, '택시운수사', '택시대리점', '삼양미터'),
  ]
  const { rows } = parseRows(aoa)
  const sorted = sortRows(rows).map(r => r.trcn)
  assert.equal(sorted[0], '180700007')                       // 날짜가 먼저
  assert.equal(sorted[1], '182150001')                       // 같은 날: 불량입고 → 수리완료 → 출고
  assert.equal(sorted.indexOf('180700006') < sorted.indexOf('180700001'), true)

  const s = summarize(rows, {
    isSeoul: d => ['서울미터', '삼양미터'].includes(d),
    pickupDealer: new Map([['182150003', '수원제일미터'], ['182150001', '서울미터'], ['182150002', '에스티에이파트너스']]),
    swaps: new Set(['180700004']),
  })
  const get = (ls, l) => ls.find(x => x.label === l)
  assert.deepEqual([get(s.outLines, '대리점 분배').T300, get(s.outLines, '대폐차').T300, get(s.outLines, '에스티에이파트너스').T300, get(s.outLines, '지방').T600], [1, 2, 1, 1])
  assert.deepEqual([get(s.inLines, '대리점 불량').T300, get(s.inLines, '대리점 불량').T600], [1, 1])
  assert.equal(get(s.inLines, '해지 단말기').T600, 1)
  assert.equal(get(s.inLines, '지방 (해지 단말기)').T600, 1)
  assert.equal(get(s.inLines, '지방').T600, 1)
  assert.equal(get(s.inLines, '예비품 불량 예상').T600, 1)
  assert.equal(get(s.inLines, '예비품 불량 예상').T300, 1)
  assert.deepEqual(s.inTotal, { T300: 2, T600: 5 })
  assert.deepEqual(s.remarks, ["입고 단말기 중, '182150001', '180700005' 단말기 2대 택시지원팀 바로 전달 (요청건)"])
  assert.equal(s.date, '2026-12-04')
  assert.equal(s.label, '2026-12-03 ~ 2026-12-04')
  assert.deepEqual(s.localDealers, ['마산 제일공사'])
  assert.equal(s.unknownIn, 3)                               // 180700005, 182150004, 180700008: 회수 기록 없음

  const html = mailHtml(s, { pad: 8, extra: '<b>추가</b> 메모', sender: '김호석', file: '이동출고현황_261204.xlsx' })
  assert.match(html, /자재센터 자동발송 메일입니다/)
  assert.match(html, /2026-12-03 ~ 2026-12-04 택시 단말기 입출고 수량/)
  assert.match(html, />8ea</)
  assert.match(html, /문의사항은 자재센터로 문의해 주시기 바랍니다/)
  assert.match(html, /자재센터 김호석/)
  assert.match(html, /&lt;b&gt;추가&lt;\/b&gt; 메모/)            // 직접 쓴 글은 그대로 글자로
})

test('수기 입고(사용중이라 전산 이동 안 됨): 따로 줄 + 특이사항 + 첨부 행', () => {
  const { header, rows } = parseRows([H, row('2026-12-04 19:00:00', '182150001', T6, '택시대리점', '택시수리센터')])
  const extra = manualRows(header, [{ trcn: '180700009', model: 'T300' }, { trcn: '182100300', model: 'T600' }], '2026-12-04', rows.length)
  assert.equal(extra[0].cells[header.indexOf('비고')], '전산 미이동 (사용중) — 수기 입력')
  assert.equal(extra[0].cells[header.indexOf('이동전 창고')], '택시운수사')
  const s = summarize([...rows, ...extra], { isSeoul: d => d === '서울미터', pickupDealer: new Map([['182100300', '수원제일미터']]), swaps: new Set() })
  const get = l => s.inLines.find(x => x.label === l)
  assert.equal(get('사용중 (전산 미이동)').T300, 1)
  assert.equal(get('지방 사용중 (전산 미이동)').T600, 1)
  assert.equal(get('사용중 (전산 미이동)').system, '택시운수사, 사용중')
  assert.deepEqual(s.inTotal, { T300: 1, T600: 2 })
  assert.match(s.remarks[0], /'180700009', '182100300' 단말기 2대 전산상 사용중으로 이동 처리 불가/)
  assert.equal(s.unknownIn, 1)                               // 수기 입고는 대리점 모름 경고에서 뺌
  const none = summarize(rows, { isSeoul: () => true, pickupDealer: new Map(), swaps: new Set() })
  assert.equal(none.inLines.some(l => /전산 미이동/.test(l.label)), false)   // 없으면 줄도 없음
})

test('비고 열이 없어도 읽힘(빈 머리 17번째 열 = 비고), 다른 엑셀은 거절', () => {
  const { header, rows } = parseRows([H.slice(0, 16), row('2026-12-04 10:00:00', '180700001', T3, '택시센터', '택시대리점', '서울미터').slice(0, 16)])
  assert.equal(header.length, 17)
  assert.equal(header.at(-1), '비고')
  assert.equal(rows[0].note, '')
  const b = parseRows([[...H.slice(0, 16), '', '', ''], [...row('2026-12-04 10:00:00', '180700001', T3, '택시센터', '택시대리점', '서울미터').slice(0, 16), '해지', '', '']])
  assert.deepEqual([b.header.length, b.header.at(-1), b.rows[0].note], [17, '비고', '해지'])
  assert.throws(() => parseRows([['a', 'b']]), /이동출고현황/)
})
