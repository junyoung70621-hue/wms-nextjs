'use client'

export default function PrintButton() {
  return (
    <button onClick={() => window.print()}
      className="h-9 px-4 shrink-0 whitespace-nowrap rounded-[4px] bg-[#D60051] text-white text-[13px] font-bold hover:bg-[#A3003D]">
      인쇄
    </button>
  )
}
