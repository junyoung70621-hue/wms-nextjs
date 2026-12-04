import { NextResponse } from 'next/server'
import JSZip from 'jszip'
import { getSession } from '@/lib/session'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { fetchConfirm, confirmName } from '@/lib/taxiReport'

const MAX_ZIP = 30   // 응답 4.5MB 한도 (확인서 1건 ≈ 100KB). 화면(TaxiReportTabs)도 같은 수

// 선택한 확인서 여러 건 → ZIP.  body: { ids: string[] }
export async function POST(request: Request) {
  const session = await getSession()
  if (!session.user) return NextResponse.json({ error: '로그인 필요' }, { status: 401 })
  if (session.user.role === 'guest') return NextResponse.json({ error: '권한 없음' }, { status: 403 })
  const body = await request.json().catch(() => ({}))
  const ids: string[] = Array.isArray(body.ids) ? body.ids.filter((x: unknown) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)) : []
  if (!ids.length) return NextResponse.json({ error: '선택된 확인서가 없습니다' }, { status: 400 })
  if (ids.length > MAX_ZIP) return NextResponse.json({ error: `한 번에 ${MAX_ZIP}건까지 받을 수 있습니다` }, { status: 400 })

  const { data: hs, error } = await getSupabaseAdmin().from('taxi_handovers').select('id,kind,dealer_name,handover_date').in('id', ids)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const zip = new JSZip(), used = new Set<string>(), failed: string[] = []
  for (let i = 0; i < (hs ?? []).length; i += 5) {   // 5건씩 동시에
    await Promise.all(hs!.slice(i, i + 5).map(async h => {
      try {
        const buf = await fetchConfirm(h.id)
        let name = confirmName(h), n = 2
        while (used.has(name)) name = `${confirmName(h)} (${n++})`
        used.add(name); zip.file(`${name}.xlsx`, buf)
      } catch { failed.push(`${h.dealer_name} ${h.handover_date}`) }
    }))
  }
  if (!used.size) return NextResponse.json({ error: '확인서를 받지 못했습니다' }, { status: 502 })
  if (failed.length) zip.file('받지 못한 확인서.txt', failed.join('\r\n'))
  const out = await zip.generateAsync({ type: 'uint8array' })
  const stamp = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
  return new Response(new Blob([out as BlobPart]), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="taxi-confirm.zip"; filename*=UTF-8''${encodeURIComponent(`택시확인서_${stamp}.zip`)}`,
    },
  })
}
