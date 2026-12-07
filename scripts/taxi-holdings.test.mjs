// 실행: node --test scripts/taxi-holdings.test.mjs   (기사 보유 수정 — 복구 계획·실적 제외 표시)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planRestore, isRemovalRow, removalDate, REMOVED_MARK } from '../src/lib/taxiHoldings.ts'

const mv = (trcn_id, direction, upload_date, uploaded_at, driver_name = null) => ({ id: `${trcn_id}-${direction}-${upload_date}`, trcn_id, direction, driver_name, upload_date, uploaded_at })
const dv = (id, trcn_id, delivery_date, delivered_at, handover_id = null, dealer_name = '서울미터') => ({ id, trcn_id, delivery_date, delivered_at, dealer_name, notes: null, handover_id })

test('복구: 최신 출고 뒤 배송만 지우고, 그 전 실제 배송(청구 이력)은 남김', () => {
  const moves = [
    mv('182122071', 'in', '2026-11-03', '2026-11-03T05:47:20+00:00'), mv('182122071', 'out', '2026-11-04', '2026-11-04T06:28:53+00:00', '조기사'),
    mv('182122071', 'in', '2026-11-16', '2026-11-16T05:17:46+00:00'), mv('182122071', 'out', '2026-11-27', '2026-11-27T05:43:48+00:00', '김기사'),
    mv('180702685', 'out', '2026-11-26', '2026-12-07T00:14:24+00:00', '김기사'),   // 날짜는 이른데 올린 시각이 늦은 출고
    mv('170000001', 'out', '2026-11-01', '2026-11-01T00:00:00+00:00', '김기사'), mv('170000001', 'in', '2026-11-20', '2026-11-20T00:00:00+00:00'),
    mv('170000002', 'out', '2026-11-01', '2026-11-01T00:00:00+00:00', '김기사'),
  ]
  const dels = [
    dv('old', '182122071', '2026-11-05', '2026-11-05T09:11:02+00:00', null, '동부택시미터'),
    dv('test', '182122071', '2026-12-04', '2026-12-04T00:35:30+00:00', 'h1'),
    dv('t2', '180702685', '2026-12-04', '2026-12-04T00:35:30+00:00', 'h1'),
  ]
  const p = planRestore(['182122071', '180702685', '170000001', '170000002', '999999999'], moves, dels)
  assert.deepEqual(p[0].ok && p[0].dels.map(d => d.id), ['test'])
  assert.equal(p[0].ok && p[0].out.driver_name, '김기사')
  assert.deepEqual(p[1].ok && p[1].dels.map(d => d.id), ['t2'])
  assert.equal(!p[2].ok && p[2].why, '출고 뒤 자재센터로 입고됨')
  assert.equal(!p[3].ok && p[3].why, '이미 기사 보유')
  assert.equal(!p[4].ok && p[4].why, '출고 기록 없음')
})

test('보유에서 빼기 표시: 대리점 없음 + 표시 메모만, 배송일은 출고일보다 앞서지 않음', () => {
  assert.ok(isRemovalRow({ dealer_name: null, notes: `${REMOVED_MARK}: 실물 없음 (홍길동)` }))
  assert.ok(!isRemovalRow({ dealer_name: '서울미터', notes: `${REMOVED_MARK}: x` }))
  assert.ok(!isRemovalRow({ dealer_name: null, notes: null }))
  assert.equal(removalDate('2026-12-07', '2026-12-09'), '2026-12-09')
  assert.equal(removalDate('2026-12-07', '2026-11-26'), '2026-12-07')
})
