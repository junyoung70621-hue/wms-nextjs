import BoxClient from './BoxClient'

type SP = Promise<{ [key: string]: string | string[] | undefined }>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || null

// 박스 QR 스캔 화면 (로그인 없이 4자리 PIN) — /rack-map?rack=… 비로그인 접근이 여기로 넘어옴
export default async function BoxPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams
  const rack = one(sp.rack), box = one(sp.box)
  if (!rack || !box) {
    return <main className="p-6 text-[14px] text-[#5A666F]">박스 QR 정보가 없습니다. 박스에 붙은 QR을 다시 찍어 주세요.</main>
  }
  return <BoxClient rack={rack} shelf={one(sp.shelf)} box={box} />
}
