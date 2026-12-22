import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'KrikBuzz Live',
  description: 'Real-time cricket match centre with live scoreboard, predictions, and chat',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}