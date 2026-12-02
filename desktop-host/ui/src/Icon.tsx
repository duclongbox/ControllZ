/* The handful of line icons the host window uses, on a 24-unit grid with the
 * same stroke style as web-client's set. Drawn here rather than imported so
 * this package does not reach into web-client's component tree. */
const PATHS = {
  monitor: 'M3 4.5h18v12H3z M8.5 20.5h7 M12 16.5v4',
  phone: 'M7.5 2.5h9v19h-9z M11 18.5h2',
  devices: 'M2.5 5h13v9.5h-13z M6 18.5h6 M9 14.5v4 M17.5 8.5h4v11h-4z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4.5 20.5c0-3.6 3.4-6 7.5-6s7.5 2.4 7.5 6',
  shield: 'M12 2.5l8 3v6.2c0 4.8-3.4 8.3-8 9.8-4.6-1.5-8-5-8-9.8V5.5z M8.5 12l2.5 2.5 4.5-5',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  pointer: 'M5.5 3.5l13 7.5-5.6 1.6-2.4 5.9z',
  volume: 'M3.5 9h4l5-4v14l-5-4h-4z M16.5 9a4 4 0 0 1 0 6 M19 6.5a7.5 7.5 0 0 1 0 11',
  qr: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h2.5v2.5H14z M17.5 17.5H20V20h-2.5z M14 20h2 M20 14v1.5',
  power: 'M12 3v8 M6.4 6.4a8 8 0 1 0 11.2 0',
  logout: 'M14 4h5v16h-5 M9.5 8l-4 4 4 4 M5.5 12h10',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 11v5.5 M12 7.5v.5',
  server: 'M4 3.5h16v7H4z M4 13.5h16v7H4z M7.5 7h.5 M7.5 17h.5',
  link: 'M10 14a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1 1 M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1-1',
  refresh: 'M20 11a8 8 0 0 0-14.5-4.5L3.5 9 M3.5 4v5h5 M4 13a8 8 0 0 0 14.5 4.5l2-2.5 M20.5 20v-5h-5',
  arrow: 'M5 12h14 M13 6l6 6-6 6',
  stop: 'M7 7h10v10H7z',
  sliders: 'M4 7h9 M19 7h1 M4 17h1 M11 17h9 M16 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z M8 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  laptop: 'M4.5 5h15v11h-15z M2 19.5h20',
  back: 'M15 6l-6 6 6 6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
