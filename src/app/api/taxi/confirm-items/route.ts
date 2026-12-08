import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { requireTaxiUser } from '@/lib/taxiAuth'

// 납품확인서 소모품 줄 — 기사 앱이 확인서 엑셀 G열(14줄)과 기사 앱 '납품확인서 소모품' 입력 칸에 씀
// app_settings('taxi_confirm_items') = { items: [{ name, split? }] }  split = 한 줄을 신규 / 재활용 칸으로 나눔
// 기본값 = 기사 앱(wms-nextjs2) src/lib/confirmItems.ts 의 DEFAULT_ITEMS 와 같게
const KEY = 'taxi_confirm_items'
const ROWS = 14   // 양식의 소모품 칸 수. 넘는 품목은 확인서 '기타 소모품자재' 칸에 적힘
const MAX = 40
type Item = { name: string; split?: boolean }
const DEFAULT_ITEMS: Item[] = [
  { name: 'T300 메인케이블' }, { name: '전원케이블', split: true }, { name: '백케이스커버' }, { name: '보조브라켓' },
  { name: '프린트커버' }, { name: '신형듀얼락' }, { name: '프린터 롤러' }, { name: '리어커버 폼' },
  { name: 'T600 메인케이블' }, { name: 'T600 GPS' }, { name: 'T600 프린터 케이블' }, { name: '미터기 전원 연장 케이블' },
  { name: 'T600 빈차등 케이블' }, { name: 'T600 Y자 전원 분기 케이블' },
]
// 확인서의 다른 칸(패드·LG 표·T600 프린터)으로 가는 이름 → 소모품 줄로 쓰면 수량이 그 칸으로 가 버림
const RESERVED = new Set(['패드', '텔라딘TX401', '텔라딘TX500', '텔라딘TX700', '에이엠AS', 'T600프린터단말기'])
const key = (s: string) => s.replace(/[\s:：]/g, '').toUpperCase()
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

/** 화면에서 온 목록 검사. 빈 줄은 버림, 같은 이름(공백 무시)·예약 이름은 거절 */
function clean(v: unknown): Item[] | string {
  if (!Array.isArray(v)) return '목록 형식이 올바르지 않습니다'
  const out: Item[] = [], seen = new Set<string>()
  for (const r of v.slice(0, 200)) {
    const name = String(r?.name ?? '').replace(/\s+/g, ' ').trim()
    if (!name) continue
    if (name.length > 30) return `이름은 30자까지입니다: ${name.slice(0, 30)}…`
    if (RESERVED.has(key(name))) return `${name} 은(는) 확인서의 다른 칸(패드·LG 표·T600 프린터)에 들어가는 품목이라 소모품 줄로 쓸 수 없습니다`
    const split = r?.split === true
    for (const n of split ? [`${name} 신규`, `${name} 재활용`] : [name]) {
      if (seen.has(key(n))) return `같은 이름이 두 번 있습니다: ${n}`
      seen.add(key(n))
    }
    out.push(split ? { name, split } : { name })
  }
  if (!out.length) return '품목을 한 개 이상 넣어 주세요'
  return out.length > MAX ? `품목은 ${MAX}개까지입니다` : out
}

export async function GET() {
  const a = await requireTaxiUser(false); if (a.res) return a.res
  const { data, error } = await getSupabaseAdmin().from('app_settings').select('value,updated_by,updated_at').eq('key', KEY).maybeSingle()
  const saved = data?.value?.items
  return NextResponse.json({
    items: Array.isArray(saved) && saved.length ? saved : DEFAULT_ITEMS, defaults: DEFAULT_ITEMS, rows: ROWS,
    saved: !!data, ready: !error,
    updated: data ? `${data.updated_by ?? ''} ${String(data.updated_at).slice(0, 16).replace('T', ' ')}`.trim() : null,
  })
}

export async function PUT(request: Request) {
  const a = await requireTaxiUser(true); if (a.res) return a.res
  const b = await request.json().catch(() => ({}))
  const items = clean(b.items)
  if (typeof items === 'string') return bad(items)
  const { error } = await getSupabaseAdmin().from('app_settings')
    .upsert({ key: KEY, value: { items }, updated_by: a.user.name, updated_at: new Date().toISOString() })
  if (error) return bad(/app_settings/.test(error.message) ? 'DB 설정이 필요합니다 (db_migrations/app_settings.sql 실행)' : error.message, 500)
  return NextResponse.json({ ok: true, items })
}
