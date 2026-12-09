// 자재창고 현황표 카드 — 센터별 양식 (status_card_template.settings). 클라이언트에서도 import → DB 접근 금지
export type CardLabels = { rack: string; box: string; mid: string; erp: string; name: string; qty: string }
export type CardTemplate = { title: string; labels: CardLabels; showQr: boolean }

export const DEFAULT_TEMPLATE: CardTemplate = {
  title: '자재창고 현황표',
  labels: { rack: '렉No', box: 'BOX', mid: '분류', erp: 'ERP', name: '자재명', qty: '수량' },
  showQr: true, // 렉·박스가 있는 자재(자재센터)만 QR이 생김
}
// 현황표 '표시'(다시 뽑을 자재) 저장 키 — app_settings, 값 { ids: warehouse.id[] }
export const marksKey = (center: string) => `status_card_marks:${center}`
export const TEMPLATE_DB_MSG = 'DB 설정이 필요합니다 (db_migrations/status_card_template.sql 실행)'

const str = (v: unknown, d: string) => (typeof v === 'string' ? v.trim().slice(0, 30) : d)

// 저장값/요청값 → 항상 완전한 양식 (빈 항목명은 기본값으로)
export function normalizeTemplate(raw: unknown): CardTemplate {
  const r = (raw ?? {}) as Partial<CardTemplate> & { labels?: Partial<CardLabels> }
  const labels = { ...DEFAULT_TEMPLATE.labels }
  for (const k of Object.keys(labels) as (keyof CardLabels)[]) labels[k] = str(r.labels?.[k], labels[k]) || DEFAULT_TEMPLATE.labels[k]
  return {
    title: str(r.title, DEFAULT_TEMPLATE.title),
    labels,
    showQr: typeof r.showQr === 'boolean' ? r.showQr : DEFAULT_TEMPLATE.showQr,
  }
}

// 양식 수정: 관리자·자재파트는 전 센터, 그 외(게스트 제외)는 본인 센터만
export const canEditTemplate = (u: { role: string; center: string; assigned_center?: string | null } | null | undefined, center: string) =>
  !!u && u.role !== 'guest' &&
  (u.role === 'admin' || u.role === 'materials' || (u.assigned_center ?? u.center) === center)
