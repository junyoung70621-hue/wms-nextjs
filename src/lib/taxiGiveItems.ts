// 양품출고 때 기사에게 같이 주는 소모품 = 기사 앱 '소모품·자재' 화면(전달)에서 기사가 누르는 품목 그대로.
// 이름이 한 글자라도 다르면 기사 앱 전달 때 원장에서 안 빠짐 → 기사 앱(wms-nextjs2) src/lib/sheetItems.ts DELIVERY_ITEMS,
// src/lib/confirmItems.ts DEFAULT_ITEMS·SAME_AS, ui/flows.tsx MaterialStep 과 같게 유지
export interface ConfirmItem { name: string; split?: boolean }
export interface GiveItem { group: string; name: string }

export const SHEET_DELIVERY_ITEMS: GiveItem[] = [
  { group: '패드', name: '패드' },
  { group: 'LGT A/S용', name: '텔라딘 TX401' }, { group: 'LGT A/S용', name: '텔라딘 TX500' },
  { group: 'LGT A/S용', name: '텔라딘 TX700' }, { group: 'LGT A/S용', name: '에이엠 AS' }, { group: 'LGT A/S용', name: '신규 유심' },
  { group: '빈차등', name: '빈차등' }, { group: '빈차등', name: '빈차등 케이블' },
  { group: '소모품', name: '차세대 듀얼락' }, { group: '소모품', name: '설치 브라켓' }, { group: '소모품', name: '프린트 커버' },
  { group: '소모품', name: 'T600 프린터 단말기' }, { group: '소모품', name: 'T600 케이블 자재' },
  { group: '소모품', name: '프린터 롤러' }, { group: '소모품', name: '저항' },
]
export const CONFIRM_DEFAULT_ITEMS: ConfirmItem[] = [
  { name: 'T300 메인케이블' }, { name: '전원케이블', split: true }, { name: '백케이스커버' }, { name: '보조브라켓' },
  { name: '프린트커버' }, { name: '신형듀얼락' }, { name: '프린터 롤러' }, { name: '리어커버 폼' },
  { name: 'T600 메인케이블' }, { name: 'T600 GPS' }, { name: 'T600 프린터 케이블' }, { name: '미터기 전원 연장 케이블' },
  { name: 'T600 빈차등 케이블' }, { name: 'T600 Y자 전원 분기 케이블' },
]
const SAME_AS_CONFIRM = ['신형듀얼락']   // 기사 앱이 '차세대 듀얼락' 칸으로 대신 받음
const flat = (s: string) => s.replace(/\s/g, '').toUpperCase()

/** 기사 앱 전달 화면 순서: 현황표 칸 → 납품확인서 소모품 줄(나눈 줄은 신규/재활용, 현황표와 같은 이름은 뺌) */
export function giveItems(confirm: ConfirmItem[]): GiveItem[] {
  const sheet = new Set(SHEET_DELIVERY_ITEMS.map(i => flat(i.name)))
  const form = confirm.flatMap(i => (i.split ? [`${i.name} 신규`, `${i.name} 재활용`] : [i.name]))
    .filter(n => !sheet.has(flat(n)) && !SAME_AS_CONFIRM.some(s => flat(s) === flat(n)))
    .map(name => ({ group: '납품확인서 소모품', name }))
  return [...SHEET_DELIVERY_ITEMS, ...form]
}
