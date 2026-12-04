// 박스 QR 라벨 표기 — 렉10-1-선반3-BOX10 (선반 미지정이면 선반 생략)
export const boxLabel = (rack: string, shelf: string | null, box: string) =>
  `렉${rack}${shelf ? `-선반${shelf}` : ''}-BOX${box}`
