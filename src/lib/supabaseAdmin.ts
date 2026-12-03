// 서버 전용 Supabase 클라이언트 (service_role — RLS 우회).
//   신규 taxi_* 테이블(RLS ON + 정책 없음)은 이 클라이언트로만 접근된다.
//   SUPABASE_SERVICE_ROLE_KEY 는 NEXT_PUBLIC_ 이 아니라 브라우저 번들에 포함되지 않는다.
//   → route handler / 서버 컴포넌트에서만 import 할 것. (wms-nextjs2 에 같은 파일 사본 있음)
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

let client: SupabaseClient | null = null

export function getSupabaseAdmin(): SupabaseClient {
  if (client) return client
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Supabase 환경변수 누락: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  return client
}
