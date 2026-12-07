// 기사 보유 수정 (자재담당자) — 순수 함수만. DB 처리는 /api/taxi/holdings
//   보유 판정(computeTaxiStatus): 최신 out 이 최신 in 보다 늦고, 그 out 이후(키 >=) 배송이 없으면 기사 보유
//   키 = "날짜|시각" 문자열 (out: upload_date|uploaded_at, 배송: delivery_date|delivered_at)

/** '보유에서 빼기' 표시 — taxi_deliveries 에 대리점 없이 이 글로 시작하는 메모로 남김. 실적(청구)에서는 제외 */
export const REMOVED_MARK = '보유 제외'
export const isRemovalRow = (r: { dealer_name: string | null; notes?: string | null }) =>
  !r.dealer_name && !!r.notes?.startsWith(REMOVED_MARK)

export interface Move { id: string; trcn_id: string; direction: string; driver_name: string | null; upload_date: string | null; uploaded_at: string | null }
export interface Delv { id: string; trcn_id: string; delivery_date: string | null; delivered_at: string | null; dealer_name: string | null; notes: string | null; handover_id: string | null }
export type RestoreItem =
  | { trcn_id: string; ok: true; out: Move; dels: Delv[] }
  | { trcn_id: string; ok: false; why: string }

const mk = (r: Move) => `${r.upload_date ?? ''}|${r.uploaded_at ?? ''}`
const dk = (r: Delv) => `${r.delivery_date ?? ''}|${r.delivered_at ?? ''}`

/** 보유 복구 계획: 최신 출고 이후의 배송만 지움 (그 전 배송은 실제 청구 이력이라 그대로) */
export function planRestore(trcns: string[], moves: Move[], dels: Delv[]): RestoreItem[] {
  return trcns.map(t => {
    const ms = moves.filter(m => m.trcn_id === t)
    const latest = (dir: string) => ms.filter(m => m.direction === dir).reduce<Move | null>((a, m) => (!a || mk(m) > mk(a) ? m : a), null)
    const out = latest('out'), inn = latest('in')
    if (!out) return { trcn_id: t, ok: false, why: '출고 기록 없음' }
    if (inn && mk(inn) >= mk(out)) return { trcn_id: t, ok: false, why: '출고 뒤 자재센터로 입고됨' }
    const mask = dels.filter(d => d.trcn_id === t && dk(d) >= mk(out))
    if (!mask.length) return { trcn_id: t, ok: false, why: '이미 기사 보유' }
    return { trcn_id: t, ok: true, out, dels: mask }
  })
}

/** 보유에서 빼기 배송일: 오늘, 단 출고일이 더 늦으면 출고일 (배송 키가 출고 키보다 커야 빠짐) */
export const removalDate = (today: string, outDate: string | null) => (outDate && outDate > today ? outDate : today)

export const appendNote = (old: string | null, add: string) => (old ? `${old} / ${add}` : add).slice(0, 1000)
