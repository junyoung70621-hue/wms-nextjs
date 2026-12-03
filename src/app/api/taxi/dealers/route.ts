import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { requireTaxiUser } from '@/lib/taxiAuth'

const SELECT = 'id,name,aliases,region,address,office_phone,is_active'

function aliasList(v: unknown): string[] {
  const arr = Array.isArray(v) ? v : String(v ?? '').split(',')
  return [...new Set(arr.map(s => String(s).trim()).filter(Boolean))]
}

// ── 대리점 목록 ───────────────────────────────────────────────────────────────
export async function GET() {
  const a = await requireTaxiUser(false); if (a.res) return a.res
  const { data, error } = await getSupabaseAdmin().from('taxi_dealers').select(SELECT).order('name')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ data: data ?? [] })
}

// ── 대리점 등록 ─ body: { name, aliases?, region?, address?, office_phone? } ──
export async function POST(request: Request) {
  const a = await requireTaxiUser(true); if (a.res) return a.res
  const b = await request.json()
  const name = String(b.name ?? '').trim()
  if (!name) return NextResponse.json({ error: '대리점명 필요' }, { status: 400 })
  const { error } = await getSupabaseAdmin().from('taxi_dealers').insert({
    name, aliases: aliasList(b.aliases), region: String(b.region ?? '').trim() || null,
    address: String(b.address ?? '').trim() || null, office_phone: String(b.office_phone ?? '').trim() || null,
  })
  if (error) return NextResponse.json({ error: error.code === '23505' ? '같은 대리점명이 이미 있습니다' : error.message }, { status: 400 })
  return NextResponse.json({ ok: true })
}

// ── 대리점 수정 ─ body: { id, name?, aliases?, region?, address?, office_phone?, is_active? }
//   (삭제 없음 — 과거 확인서가 참조하므로 is_active=false 로 숨김)
export async function PATCH(request: Request) {
  const a = await requireTaxiUser(true); if (a.res) return a.res
  const b = await request.json()
  if (!b.id) return NextResponse.json({ error: 'id 필요' }, { status: 400 })
  const patch: Record<string, unknown> = {}
  if (b.name !== undefined) {
    const nm = String(b.name).trim()
    if (!nm) return NextResponse.json({ error: '대리점명 필요' }, { status: 400 })
    patch.name = nm
  }
  if (b.aliases !== undefined) patch.aliases = aliasList(b.aliases)
  for (const k of ['region', 'address', 'office_phone'] as const)
    if (b[k] !== undefined) patch[k] = String(b[k]).trim() || null
  if (b.is_active !== undefined) patch.is_active = !!b.is_active
  const { error } = await getSupabaseAdmin().from('taxi_dealers').update(patch).eq('id', b.id)
  if (error) return NextResponse.json({ error: error.code === '23505' ? '같은 대리점명이 이미 있습니다' : error.message }, { status: 400 })
  return NextResponse.json({ ok: true })
}
