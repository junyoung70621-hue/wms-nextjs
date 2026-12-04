import { randomBytes } from 'crypto'
import { supabase } from './supabase'
import { BUS_CENTERS, fieldManageableCenters } from '@/constants/centers'
import type { SessionUser } from './session'

// 현장센터 차량 재고 QR — 센터 창고 QR(kind=center) / 현장직원 차량 QR(kind=staff). db_migrations/field_vehicle.sql
export type FieldQr = { id: number; kind: 'center' | 'staff'; center: string; name: string | null; token: string; active: boolean }

export const FIELD_CENTERS = BUS_CENTERS // 강서·강북·강동·강남·인천

// QR 속 랜덤 코드 (24자, URL 안전). 추측 불가 → PIN 없이 QR 자체가 열쇠, 분실 시 재발급
export const newToken = () => randomBytes(18).toString('base64url')

// 테이블 미생성(SQL 미적용) 감지 → 사용자에게 안내
export const isMissingTable = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || /does not exist|schema cache/i.test(e.message ?? ''))
export const DB_SETUP_MSG = 'DB 설정이 필요합니다 (db_migrations/field_vehicle.sql 실행)'

export async function fieldByToken(token: string): Promise<FieldQr | null> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) return null
  const { data } = await supabase.from('field_qr').select('*').eq('token', token).eq('active', true).maybeSingle()
  return (data as FieldQr | null) ?? null
}

// 차량 재고 원자적 증감 (DB 함수). 반환 = 변경 후 수량, null = 차량 재고 부족
export async function vehicleAdjust(staffId: number, itemId: number, delta: number) {
  const { data, error } = await supabase.rpc('vehicle_adjust', { p_staff: staffId, p_item: itemId, p_delta: delta })
  if (error) throw error
  return data as number | null
}

// 관리 권한: 관리자·자재파트 = 5개 센터 전체, 버스센터 센터장 = 본인 센터
export const manageableCenters = (u: SessionUser | undefined | null): string[] =>
  u ? fieldManageableCenters(u.role, u.assigned_center ?? u.center) : []

export const fieldLabel = (q: Pick<FieldQr, 'kind' | 'center' | 'name'>) =>
  q.kind === 'center' ? `${q.center} 창고` : `${q.center} ${q.name} 차량`
