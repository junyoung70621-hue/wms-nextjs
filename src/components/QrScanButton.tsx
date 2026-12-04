'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ScanLine, X } from 'lucide-react'
import jsQR from 'jsqr'

// 박스 QR(/rack-map?rack=…&box=…) → 박스 팝업, 현장 QR(/f/토큰) → 센터 창고·차량 화면.
// iOS Safari엔 BarcodeDetector가 없어 jsQR 한 경로로 통일.
export default function QrScanButton({ className = '' }: { className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)} aria-label="QR 스캔"
        className={`flex items-center gap-1 px-3 h-full border-l border-[#E3E1DE] text-[12.5px] text-[#2F3941] font-medium whitespace-nowrap hover:bg-[#F6F6F7] transition-colors ${className}`}>
        <ScanLine size={15} strokeWidth={2} />
        <span className="hidden sm:inline">QR 스캔</span>
      </button>
      {open && <Scanner onClose={() => setOpen(false)} />}
    </>
  )
}

function Scanner({ onClose }: { onClose: () => void }) {
  const router = useRouter()
  const videoRef = useRef<HTMLVideoElement>(null)
  const [msg, setMsg] = useState('박스 QR을 화면 가운데에 맞춰 주세요')

  // 마운트 1회만 카메라 시작 (부모 TopBar가 매초 리렌더 → onClose 의존 시 카메라 재시작됨)
  useEffect(() => {
    let stream: MediaStream | null = null
    let raf = 0
    let stopped = false
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })

    let last = 0
    const scan = (t: number) => {
      const v = videoRef.current
      if (stopped || !v || !ctx) return
      // 10fps, 가로 640px로 축소해 디코드 (전체 해상도 매 프레임은 폰 발열·배터리 소모)
      if (t - last >= 100 && v.readyState >= 2 && v.videoWidth) {
        last = t
        const scale = Math.min(1, 640 / v.videoWidth)
        canvas.width = Math.round(v.videoWidth * scale)
        canvas.height = Math.round(v.videoHeight * scale)
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
        const code = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)
        if (code?.data) {
          const target = qrPath(code.data)
          if (target) { stopped = true; onClose(); router.push(target); return }
          setMsg('이 앱의 QR(박스·센터·차량)이 아닙니다')
        }
      }
      raf = requestAnimationFrame(scan)
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setMsg('이 브라우저는 카메라를 지원하지 않습니다 (HTTPS 필요)')
    } else {
      navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        .then(s => {
          if (stopped) { s.getTracks().forEach(t => t.stop()); return }
          stream = s
          const v = videoRef.current!
          v.srcObject = s
          v.play().catch(() => {})
          raf = requestAnimationFrame(scan)
        })
        .catch(() => setMsg('카메라를 열 수 없습니다. 브라우저 카메라 권한을 허용해 주세요.'))
    }

    return () => {
      stopped = true
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach(t => t.stop())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="fixed inset-0 z-[100] bg-black flex flex-col">
      <div className="flex items-center justify-between px-4 h-14 text-white">
        <span className="text-[14px] font-bold">박스 QR 스캔</span>
        <button onClick={onClose} aria-label="닫기" className="p-2"><X size={20} /></button>
      </div>
      <div className="relative flex-1 overflow-hidden">
        <video ref={videoRef} playsInline muted className="absolute inset-0 w-full h-full object-cover" />
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="w-[65vmin] h-[65vmin] border-2 border-white/90 rounded-lg shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
        </div>
      </div>
      <div className="px-4 py-4 text-center text-[13px] text-white/90">{msg}</div>
    </div>
  )
}

// QR 내용 → 앱 내부 경로 (도메인 무관). 현장 QR(/f/토큰) 또는 박스 QR(/rack-map + rack·box)만 허용
export function qrPath(text: string): string | null {
  try {
    const u = new URL(text, 'https://x')
    if (/^\/f\/[A-Za-z0-9_-]{8,64}$/.test(u.pathname)) return u.pathname
    if (u.pathname !== '/rack-map' || !u.searchParams.get('rack') || !u.searchParams.get('box')) return null
    u.searchParams.set('t', String(Date.now())) // 같은 박스 재스캔도 팝업 다시 열림
    return `/rack-map?${u.searchParams.toString()}`
  } catch { return null }
}
