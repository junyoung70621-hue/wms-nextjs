import { redirect } from 'next/navigation'

// 예전 박스 QR 라벨(작은 QR 40칸) 화면은 없앰 → 자재센터 현황표 카드(QR 포함)로. 예전 링크·즐겨찾기용
type SP = Promise<{ [key: string]: string | string[] | undefined }>

export default async function RackLabelsPage({ searchParams }: { searchParams: SP }) {
  const rack = (await searchParams).rack
  const r = (Array.isArray(rack) ? rack[0] : rack)?.trim()
  redirect(`/status-cards?center=${encodeURIComponent('자재센터')}${r ? `&rack=${encodeURIComponent(r)}` : ''}`)
}
