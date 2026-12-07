import { NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { requireTaxiUser } from '@/lib/taxiAuth'

// pin_hash 는 절대 응답에 넣지 않는다
const SELECT = 'id,name,full_name,phone,pin_hash,pin_locked_until,pin_fail_count,sig_path,is_active,sort_order'

// ── 기사 목록 (로그인 누구나 — 출고 업로드의 담당기사 선택에도 사용) ─────────────
export async function GET() {
  const a = await requireTaxiUser(false); if (a.res) return a.res
  const q = (cols: string) => getSupabaseAdmin().from('taxi_drivers').select(cols).order('sort_order').order('name')
  // last_seen_at 은 db_migrations/taxi_driver_last_seen.sql 실행 전엔 없음 → 없이 다시
  let { data, error } = await q(SELECT + ',last_seen_at')
  if (error?.code === '42703') ({ data, error } = await q(SELECT))
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const now = Date.now()
  return NextResponse.json({
    data: ((data ?? []) as unknown as { pin_hash: string | null; sig_path: string | null; pin_locked_until: string | null }[]).map(({ pin_hash, sig_path, pin_locked_until, ...d }) => ({
      ...d,
      has_pin: !!pin_hash,
      has_sig: !!sig_path,
      locked: !!pin_locked_until && new Date(pin_locked_until).getTime() > now,
    })),
  })
}

// ── 기사 등록 ─ body: { name, full_name, phone?, sort_order? } ───────────────
export async function POST(request: Request) {
  const a = await requireTaxiUser(true); if (a.res) return a.res
  const b = await request.json()
  const name = String(b.name ?? '').trim()
  if (!name) return NextResponse.json({ error: '이름(호칭) 필요' }, { status: 400 })
  if (name === '추가출고' || name === '미배정') return NextResponse.json({ error: '예약된 이름입니다' }, { status: 400 })
  const { error } = await getSupabaseAdmin().from('taxi_drivers').insert({
    name, full_name: String(b.full_name ?? '').trim(), phone: String(b.phone ?? '').trim() || null,
    sort_order: Number(b.sort_order) || 100,
  })
  if (error) return NextResponse.json({ error: error.code === '23505' ? '같은 이름이 이미 있습니다' : error.message }, { status: 400 })
  return NextResponse.json({ ok: true })
}

// ── 기사 수정 / PIN 설정 / 잠금 해제 / 이름 변경 / 본인서명 초기화 ─────────────────
// body: { id, full_name?, phone?, is_active?, sort_order?, name?, pin?, unlock?, clear_sig? }
export async function PATCH(request: Request) {
  const a = await requireTaxiUser(true); if (a.res) return a.res
  const b = await request.json()
  const id = String(b.id ?? '')
  if (!id) return NextResponse.json({ error: 'id 필요' }, { status: 400 })
  const db = getSupabaseAdmin()
  if (b.pin !== undefined && !/^\d{4}$/.test(String(b.pin))) return NextResponse.json({ error: 'PIN 은 숫자 4자리' }, { status: 400 })

  // 이름(호칭) 변경은 기존 출고·배송 기록의 driver_name 까지 함께 바꿔야 함 → DB 함수
  if (b.name !== undefined) {
    const nm = String(b.name).trim()
    if (nm === '추가출고' || nm === '미배정') return NextResponse.json({ error: '예약된 이름입니다' }, { status: 400 })
    const { error } = await db.rpc('taxi_rename_driver', { p_id: id, p_new: nm })
    if (error) return NextResponse.json({ error: error.code === '23505' ? '같은 이름이 이미 있습니다' : error.message }, { status: 400 })
  }

  const patch: Record<string, unknown> = {}
  if (b.full_name !== undefined) patch.full_name = String(b.full_name).trim()
  if (b.phone !== undefined) patch.phone = String(b.phone).trim() || null
  if (b.is_active !== undefined) patch.is_active = !!b.is_active
  if (b.sort_order !== undefined) patch.sort_order = Number(b.sort_order) || 100
  if (b.unlock) { patch.pin_fail_count = 0; patch.pin_locked_until = null }
  // 서명 초기화: 기사 앱 다음 실행 때 서명 등록 화면이 다시 뜸. 지난 확인서는 건마다 서명을 복사해 둬서 영향 없음
  if (b.clear_sig) {
    patch.sig_path = null
    await db.storage.from('taxi-signatures').remove([`driver/${id}/master.png`])
  }
  if (b.pin !== undefined) {
    const pin = String(b.pin)
    const { data: cur } = await db.from('taxi_drivers').select('pin_version').eq('id', id).single()
    patch.pin_hash = await bcrypt.hash(pin, 10)
    patch.pin_version = (cur?.pin_version ?? 1) + 1   // 기존 기기 로그인 무효화
    patch.pin_fail_count = 0
    patch.pin_locked_until = null
  }
  if (Object.keys(patch).length) {
    const { error } = await db.from('taxi_drivers').update(patch).eq('id', id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
