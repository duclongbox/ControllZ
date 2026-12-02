import qrcode from 'qrcode-generator'

/**
 * A QR code as inline SVG. Always dark-on-white with a quiet zone, whatever
 * the theme: phone cameras read that reliably and the inverse poorly.
 */
export function QrCode({ value, size = 168, label }: { value: string; size?: number; label: string }) {
  const qr = qrcode(0, 'M')
  qr.addData(value)
  qr.make()
  const count = qr.getModuleCount()
  const quiet = 4
  let path = ''
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) path += `M${col + quiet} ${row + quiet}h1v1h-1z`
    }
  }
  const extent = count + quiet * 2
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${extent} ${extent}`}
      shapeRendering="crispEdges"
    >
      <rect width={extent} height={extent} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  )
}
