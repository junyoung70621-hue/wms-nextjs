import { getSupabaseAdmin } from './supabaseAdmin'

// 현황표 '표시'(다시 뽑을 자재) — app_settings('status_card_marks:<센터>') = { notes: { [warehouse.id]: 메모 } }
// 키가 곧 표시된 자재. 메모 = QR 화면에서 적은 '바꿀 내용' (없으면 '')
// ponytail: 읽고-고쳐-쓰기라 두 사람이 같은 순간 저장하면 한쪽이 덮일 수 있음. 문제 되면 전용 테이블(행 단위)로
export type Marks = Record<string, string>
const key = (center: string) => `status_card_marks:${center}`

export async function readMarks(center: string): Promise<Marks> {
  const { data, error } = await getSupabaseAdmin().from('app_settings').select('value').eq('key', key(center)).maybeSingle()
  if (error) throw error
  const v = data?.value ?? {}
  if (v.notes && typeof v.notes === 'object') return v.notes as Marks
  return Object.fromEntries((Array.isArray(v.ids) ? v.ids : []).map((id: number) => [String(id), ''])) // 예전 { ids } 형식
}

export async function updateMarks(center: string, by: string, change: (m: Marks) => void): Promise<Marks> {
  const m = await readMarks(center)
  change(m)
  const { error } = await getSupabaseAdmin().from('app_settings').upsert({
    key: key(center), value: { notes: m }, updated_by: by, updated_at: new Date().toISOString(),
  })
  if (error) throw error
  return m
}
