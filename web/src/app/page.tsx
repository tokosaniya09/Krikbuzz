'use client'

import { useEffect, useState } from 'react'

export default function Home() {
  const [health, setHealth] = useState<{ status: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function fetchHealth() {
      try {
        const res = await fetch('http://localhost:3000/api/health')
        if (!res.ok) throw new Error('Health check failed')
        const data = await res.json()
        setHealth(data)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unknown error')
      } finally {
        setLoading(false)
      }
    }
    fetchHealth()
  }, [])

  if (loading) return <div>Loading...</div>
  if (error) return <div>Error: {error}</div>

  return (
    <main style={{ padding: '2rem', maxWidth: '800px', margin: '0 auto' }}>
      <h1>KrikBuzz Live</h1>
      <p>Real-time cricket match centre</p>
      <hr />
      <h2>Health Check</h2>
      <pre>{JSON.stringify(health, null, 2)}</pre>
      <p>Server running at <code>http://localhost:3000</code></p>
    </main>
  )
}