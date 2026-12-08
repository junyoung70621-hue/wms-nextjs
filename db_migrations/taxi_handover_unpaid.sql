-- 기사 앱 전달 마지막 질문 '오늘 더 못 준 수량' → 업무 마감 엑셀·현황표 미납 칸 (재실행 안전)
--   unpaid = { "T600": n, "T300": n }  · '아니요' = 0, 0 · null = 질문 전 옛 앱 기록
--   기사 앱(wms-nextjs2) POST /api/handovers 가 taxi_submit_handover 뒤에 따로 채움 (비어 있을 때만)
--   ※ 기사 앱 배포 전에 실행: 업무 마감 엑셀이 이 열을 읽음
alter table taxi_handovers add column if not exists unpaid jsonb;
