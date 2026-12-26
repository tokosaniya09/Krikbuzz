'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Ball, Bucket, LeaderboardEntry, Scoreboard, User, WSMessage } from '@krikbuzz/shared'

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:3000'
const MATCH_ID = 'demo'

type WSStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected'
type AuthMode = 'login' | 'signup'
type View = 'match' | 'predictions' | 'chat' | 'ask'

const BUCKET_LABELS: Record<Bucket, string> = {
  '0-5': '0–5 runs',
  '6-10': '6–10 runs',
  '11+': '11+ runs',
}

const BUCKET_SHORT: Record<Bucket, string> = {
  '0-5': '0-5',
  '6-10': '6-10',
  '11+': '11+',
}

const RUN_COLORS: Record<number, string> = {
  0: '#9aa7a0',
  1: '#2ecc71',
  2: '#2ecc71',
  3: '#2ecc71',
  4: '#3498db',
  6: '#f1c40f',
}

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

function getToken(): string | null {
  try {
    return localStorage.getItem('kb_token')
  } catch {
    return null
  }
}

function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem('kb_token', token)
    else localStorage.removeItem('kb_token')
  } catch {}
}

async function authFetch(url: string, opts: RequestInit = {}) {
  const token = getToken()
  const headers = { ...(opts.headers || {}) } as any
  if (token) headers['Authorization'] = `Bearer ${token}`
  return fetch(url, { ...opts, headers })
}

async function fetchMe() {
  const res = await authFetch(`${API_BASE}/api/auth/me`, {
    headers: { 'Accept': 'application/json' },
  })
  if (res.status === 401) {
    setToken(null)
    return null
  }
  if (!res.ok) throw new Error(`Failed to restore session: ${res.status}`)
  return res.json() as Promise<{ user: User }>
}

async function fetchMyPrediction(innings: number, over: number) {
  const res = await authFetch(`${API_BASE}/api/matches/${MATCH_ID}/my-prediction?innings=${innings}&over=${over}`, {
    headers: { 'Accept': 'application/json' },
  })
  if (res.status === 401) return null
  if (!res.ok) throw new Error(`Failed to load prediction: ${res.status}`)
  return res.json() as Promise<{ prediction: { cycle: number; innings: number; over: number; bucket: Bucket } | null }>
}

async function fetchMatchState() {
  const res = await fetch(`${API_BASE}/api/matches/${MATCH_ID}`)
  if (!res.ok) throw new Error(`Failed to load match: ${res.status}`)
  return res.json()
}

async function fetchLeaderboard() {
  const res = await fetch(`${API_BASE}/api/matches/${MATCH_ID}/leaderboard`)
  if (!res.ok) throw new Error(`Failed to load leaderboard: ${res.status}`)
  return res.json()
}

async function fetchBallsSince(since: number) {
  const res = await fetch(`${API_BASE}/api/matches/${MATCH_ID}/balls?since=${since}`)
  if (!res.ok) throw new Error(`Failed to fetch balls: ${res.status}`)
  return res.json()
}

async function fetchChat() {
  const res = await fetch(`${API_BASE}/api/matches/${MATCH_ID}/chat`)
  if (!res.ok) throw new Error(`Failed to load chat: ${res.status}`)
  return res.json()
}

async function submitPrediction(innings: number, over: number, bucket: Bucket) {
  const res = await authFetch(`${API_BASE}/api/matches/${MATCH_ID}/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ innings, over, bucket }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = body.error || {}
    throw new Error(err.message || `Prediction failed (${res.status})`)
  }
  return body
}

async function sendChatMessage(text: string) {
  const res = await authFetch(`${API_BASE}/api/matches/${MATCH_ID}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = body.error || {}
    throw new Error(err.message || `Message failed (${res.status})`)
  }
  return body
}

async function logoutUser() {
  try {
    await authFetch(`${API_BASE}/api/auth/logout`, { method: 'POST' })
  } catch {}
  setToken(null)
}

async function loginUser(email: string, password: string) {
  const res = await fetch(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const body = await res.json()
  if (!res.ok) throw new Error(body.error?.message || 'Login failed')
  if (body.token) setToken(body.token)
  return body as { user: User; token?: string }
}

async function signupUser(email: string, password: string, name: string) {
  const res = await fetch(`${API_BASE}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, name }),
  })
  const body = await res.json()
  if (!res.ok) throw new Error(body.error?.message || 'Signup failed')
  if (body.token) setToken(body.token)
  return body as { user: User; token?: string }
}

async function askMatch(question: string) {
  const res = await authFetch(`${API_BASE}/api/matches/${MATCH_ID}/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question }),
  })
  const body = await res.json()
  if (!res.ok) {
    const err = body.error || {}
    throw new Error(err.message || `Ask failed (${res.status})`)
  }
  return body as { answer: string }
}

// ---------------------------------------------------------------------------
// Suggestion data for Ask the Match (static suggestions, not fabricated stats)
// ---------------------------------------------------------------------------

const ASK_SUGGESTIONS = [
  'Who is batting?',
  'What is the required run rate?',
  'How many overs are left?',
  'Who is bowling now?',
  'What is the current score?',
]

// ---------------------------------------------------------------------------
// Shared colour tokens (cricket platform design system)
// ---------------------------------------------------------------------------

const COLORS = {
  bg: '#0b1616',
  surface: '#112121',
  surfaceLift: '#162d2d',
  border: '#234040',
  text: '#e8efe8',
  textDim: '#9aa7a0',
  accent: '#d4a017',
  accentDim: '#b88a15',
  live: '#2ecc71',
  wicket: '#c0392b',
  boundary4: '#3498db',
  boundary6: '#f1c40f',
  dot: '#7f8c8d',
  inputBg: '#0d1b1b',
} as const

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function Button({
  children,
  variant = 'primary',
  disabled,
  onClick,
  className = '',
  type = 'button',
}: {
  children: React.ReactNode
  variant?: 'primary' | 'ghost' | 'danger'
  disabled?: boolean
  onClick?: () => void
  className?: string
  type?: 'button' | 'submit' | 'reset'
}) {
  const base =
    'inline-flex items-center justify-center gap-0.5 rounded px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50 disabled:pointer-events-none'
  const styles: Record<string, string> = {
    primary: `bg-[${COLORS.accent}] text-[#0a1616] hover:bg-[#b88a15]`,
    ghost: `border border-[${COLORS.border}] text-[#e8efe8] hover:bg-[#162d2d]`,
    danger: `border border-[${COLORS.wicket}] text-[#f5b7b1] hover:bg-[#1a0f0f]`,
  }
  return (
    <button
      className={`${base} ${styles[variant]} ${className}`}
      disabled={disabled}
      onClick={onClick}
      type={type}
    >
      {children}
    </button>
  )
}

function Input({
  value,
  onChange,
  placeholder,
  disabled,
  type = 'text',
  required = false,
  minLength,
}: {
  value: string
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void
  placeholder: string
  disabled?: boolean
  type?: string
  required?: boolean
  minLength?: number
}) {
  return (
    <input
      className={`w-full bg-[#0d1b1b] border border-[${COLORS.border}] rounded px-3 py-2 text-sm text-[#e8efe8] placeholder-[#667a76] focus:outline-none focus:border-[#d4a017] disabled:opacity-50`}
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      disabled={disabled}
      type={type}
      required={required}
      minLength={minLength}
    />
  )
}

// ---------- Header ----------

function Header({
  wsStatus,
  user,
  onLogin,
  onLogout,
  activeView,
  setActiveView,
}: {
  wsStatus: WSStatus
  user: User | null
  onLogin: () => void
  onLogout: () => void
  activeView: View
  setActiveView: (v: View) => void
}) {
  const liveColor = wsStatus === 'connected' ? COLORS.live : COLORS.dot
  return (
    <header className="sticky top-0 z-20 border-b border-[#234040] bg-[#0b1616]/80 backdrop-blur">
      <div className="flex items-center justify-between gap-3 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-full bg-[#d4a017] flex items-center justify-center text-[#0a1616] text-xs font-bold">
            KB
          </div>
          <div className="flex flex-col leading-tight">
            <span className="text-sm font-bold text-[#e8efe8] tracking-tight">KrikBuzz</span>
            <span className="text-[10px] text-[#9aa7a0] uppercase tracking-wider">Live Match Centre</span>
          </div>
        </div>

        <div className="hidden md:flex items-center gap-6 text-xs font-medium uppercase tracking-wider text-[#9aa7a0]">
          <NavLink view="match" activeView={activeView} setActiveView={setActiveView}>
            Match
          </NavLink>
          <NavLink view="predictions" activeView={activeView} setActiveView={setActiveView}>
            Predictions
          </NavLink>
          <NavLink view="chat" activeView={activeView} setActiveView={setActiveView}>
            Chat
          </NavLink>
          <NavLink view="ask" activeView={activeView} setActiveView={setActiveView}>
            Ask Match
          </NavLink>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: liveColor }} />
            <span className="text-xs font-semibold">
              {wsStatus === 'connected' ? 'LIVE' : wsStatus === 'reconnecting' ? 'RECONNECTING…' : 'OFFLINE'}
            </span>
          </div>
          {user ? (
            <Button variant="ghost" onClick={onLogout} className="text-xs px-3 py-1.5">
              Sign out
            </Button>
          ) : (
            <Button onClick={onLogin} className="text-xs px-3 py-1.5">
              Log in
            </Button>
          )}
        </div>

        <button
          className="md:hidden p-1.5 text-[#9aa7a0] hover:text-[#e8efe8]"
          onClick={() => setActiveView(activeView === 'match' ? 'predictions' : 'match')}
        >
          ☰
        </button>
      </div>
    </header>
  )
}

// Proper NavLink with access to view state
function NavLink({ view, activeView, setActiveView, children }: { view: View; activeView: View; setActiveView: (v: View) => void; children: React.ReactNode }) {
  const active = activeView === view
  return (
    <button
      className={`px-3 py-1.5 rounded text-xs font-medium transition-colors ${
        active ? 'text-[#d4a017]' : 'text-[#9aa7a0] hover:text-[#e8efe8]'
      }`}
      onClick={() => setActiveView(view)}
    >
      {children}
    </button>
  )
}

// ---------- Stat chip ----------

function StatChip({ label, value, accent = false }: { label: string; value: string | number; accent?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10px] uppercase tracking-wider text-[#667a76]">{label}</span>
      <span className={`text-sm font-bold ${accent ? 'text-[#d4a017]' : 'text-[#e8efe8]'}`}>
        {value}
      </span>
    </div>
  )
}

// ---------- Scoreboard card ----------

function ScoreboardCard({ scoreboard }: { scoreboard: Scoreboard }) {
  return (
    <section className="border border-[#234040] bg-[#112121] rounded-xl p-4">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#9aa7a0]">Live score</h2>
        <span className="w-2 h-2 rounded-full bg-[#2ecc71] animate-pulse" />
      </div>
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <div className="text-4xl font-black text-[#e8efe8] tracking-tight">{scoreboard.runs}</div>
        <div className="flex flex-col items-end gap-0.5">
          <span className="text-[10px] uppercase tracking-wider text-[#667a76]">Wickets</span>
          <span className="text-2xl font-black text-[#c0392b]">{scoreboard.wickets}</span>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-2 text-xs">
        <StatChip label="Overs" value={scoreboard.overs} />
        <StatChip label="Run rate" value={scoreboard.runRate.toFixed(1)} />
        <StatChip label="Striker" value={scoreboard.batter.name} accent />
        <StatChip label="Bowler" value={scoreboard.bowler.name} accent />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 border-t border-[#234040]/50 pt-2">
        <div className="flex flex-col gap-0.5">
          <span className="text-[10px] uppercase tracking-wider text-[#667a76]">Striker</span>
          <span className="text-xs font-semibold text-[#e8efe8]">{scoreboard.batter.name}</span>
          <span className="text-[10px] text-[#9aa7a0]">{scoreboard.batter.runs} off {scoreboard.batter.balls}</span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="text-[10px] uppercase tracking-wider text-[#667a76]">Bowler</span>
          <span className="text-xs font-semibold text-[#e8efe8]">{scoreboard.bowler.name}</span>
          <span className="text-[10px] text-[#9aa7a0]">{scoreboard.bowler.overs} ov · {scoreboard.bowler.runs} · {scoreboard.bowler.wickets} wk</span>
        </div>
      </div>
    </section>
  )
}

// ---------- Recent deliveries ----------

function RecentDeliveries({ balls }: { balls: Ball[] }) {
  const recent = [...balls].slice(-6).reverse()
  const latest = recent[0]

  return (
    <section className="border border-[#234040] bg-[#112121] rounded-xl p-4">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#9aa7a0]">Recent deliveries</h2>
        <span className="text-[10px] text-[#667a76]">{recent.length}</span>
      </div>
      {recent.length === 0 ? (
        <div className="h-24 flex items-center justify-center text-[#667a76] text-xs">No deliveries yet</div>
      ) : (
        <div className="space-y-2">
          {recent.map((b) => {
            const isLatest = b.seq === latest?.seq
            const runColor = RUN_COLORS[b.runs] ?? COLORS.dot
            const isWicket = b.isWicket
            return (
              <div
                key={b.seq}
                className={`flex items-center gap-2.5 p-2 rounded-lg border text-xs ${
                  isLatest
                    ? 'bg-[#162d2d] border-[#d4a017] shadow-[0_0_0_1px_rgba(212,160,23,0.35)]'
                    : 'border-transparent hover:bg-[#162d2d]'
                }`}
              >
                <span className="w-10 text-[#9aa7a0] font-mono">O{b.over}.{b.ballInOver}</span>
                <span
                  className={`w-8 text-center font-bold ${isWicket ? 'text-[#c0392b]' : `text-${runColor.replace('#', '')}`}`}
                >
                  {isWicket ? 'W' : b.runs}
                </span>
                {b.extraType !== 'none' && (
                  <span className="w-10 text-[10px] text-[#9aa7a0]">{b.extraType}</span>
                )}
                <span className="flex-1 text-[#cbd5e1]">{b.batter}</span>
                <span className="text-[10px] text-[#667a76]">v {b.bowler}</span>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

// ---------- Live commentary ----------

function LiveCommentary({ balls }: { balls: Ball[] }) {
  const latest = balls[balls.length - 1]

  return (
    <section className="border border-[#234040] bg-[#112121] rounded-xl p-4 flex-1 min-h-0 flex flex-col">
      <div className="flex items-center justify-between mb-3 flex-shrink-0">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#9aa7a0]">Live commentary</h2>
        <span className="w-2 h-2 rounded-full bg-[#2ecc71] animate-pulse" />
      </div>
      <div className="flex-1 overflow-y-auto pr-1 space-y-2.5 min-h-0">
        {latest?.commentary ? (
          <div className="p-2.5 rounded-lg border-l-3 border-[#d4a017] bg-[#162d2d]">
            <p className="text-sm text-[#e8efe8] leading-relaxed">{latest.commentary}</p>
            <span className="text-[10px] text-[#667a76] mt-1 block">Latest delivery</span>
          </div>
        ) : (
          <div className="h-20 flex items-center justify-center text-[#667a76] text-xs">
            Waiting for commentary…
          </div>
        )}
      </div>
    </section>
  )
}

// ---------- Predictions ----------

function PredictionPanel({
  openForPredictions,
  currentInnings,
  myPrediction,
  predictionStatus,
  predictionError,
  user,
  onSubmit,
}: {
  openForPredictions: number | null
  currentInnings: number | null
  myPrediction: { cycle: number; innings: number; over: number; bucket: Bucket } | null
  predictionStatus: 'idle' | 'submitting' | 'submitted' | 'error'
  predictionError: string | null
  user: User | null
  onSubmit: (bucket: Bucket) => void
}) {
  const [bucket, setBucket] = useState<Bucket>('0-5')
  const isOpen = openForPredictions != null && currentInnings != null
  const alreadyPredicted = myPrediction != null

  const handleSubmit = () => {
    if (!user) return
    if (!isOpen || alreadyPredicted) return
    onSubmit(bucket)
  }

  return (
    <section className="border border-[#234040] bg-[#112121] rounded-xl p-4">
      <h2 className="text-xs font-bold uppercase tracking-wider text-[#9aa7a0] mb-3">
        Predict the over
      </h2>

      {!user ? (
        <div className="rounded-lg bg-[#162d2d] border border-[#234040] p-3">
          <p className="text-xs text-[#e8efe8] mb-2">Log in to place predictions.</p>
          <Button onClick={() => window.dispatchEvent(new Event('open-auth'))} className="w-full text-xs">
            Log in / Sign up
          </Button>
        </div>
      ) : alreadyPredicted ? (
        <div className="rounded-lg bg-[#0f2e1a] border border-[#2ecc71]/50 p-3">
          <p className="text-xs font-bold text-[#2ecc71] mb-1">✓ Prediction locked</p>
          <p className="text-xs text-[#9aa7a0]">
            {BUCKET_LABELS[myPrediction!.bucket]} · Over {myPrediction!.over}
          </p>
          <p className="text-[10px] text-[#667a76] mt-2">Wait for the over to complete to see your score.</p>
        </div>
      ) : !isOpen ? (
        <div className="rounded-lg bg-[#2e1a1a] border border-[#c0392b]/50 p-3">
          <p className="text-xs font-bold text-[#f5b7b1] mb-1">Prediction window closed</p>
          <p className="text-xs text-[#9aa7a0]">The next over will open shortly.</p>
        </div>
      ) : (
        <>
          <p className="text-xs font-semibold text-[#e8efe8] mb-2">
            Over {openForPredictions} is open
          </p>
          <div className="grid grid-cols-3 gap-1.5 mb-3">
            {Object.entries(BUCKET_LABELS).map(([key, label]) => {
              const b = key as Bucket
              const active = b === bucket
              return (
                <button
                  key={b}
                  className={`rounded px-2 py-2 text-xs font-bold transition-colors border ${
                    active
                      ? 'bg-[#d4a017] text-[#0a1616] border-transparent'
                      : 'border-[#234040] text-[#9aa7a0] hover:bg-[#162d2d] hover:border-[#d4a017]'
                  }`}
                  onClick={() => setBucket(b)}
                >
                  {label}
                </button>
              )
            })}
          </div>
          <Button onClick={handleSubmit} disabled={predictionStatus === 'submitting'} className="w-full">
            {predictionStatus === 'submitting' ? 'Submitting…' : 'Place prediction'}
          </Button>
          {predictionError && (
            <p className="text-[10px] text-[#f5b7b1] mt-2">{predictionError}</p>
          )}
        </>
      )}
    </section>
  )
}

// ---------- Leaderboard ----------

function LeaderboardPanel({ entries, userId }: { entries: LeaderboardEntry[]; userId: string | null }) {
  const myIndex = userId ? entries.findIndex((e) => e.userId === userId) : -1

  return (
    <section className="border border-[#234040] bg-[#112121] rounded-xl p-4">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#9aa7a0]">Leaderboard</h2>
        <span className="text-[10px] text-[#667a76]">{entries.length}</span>
      </div>
      {entries.length === 0 ? (
        <div className="h-20 flex items-center justify-center text-[#667a76] text-xs">
          No predictions scored yet
        </div>
      ) : (
        <div className="space-y-1.5">
          {entries.map((e, i) => {
            const isMe = userId && e.userId === userId
            return (
              <div
                key={e.userId}
                className={`flex items-center justify-between gap-3 p-2 rounded-lg border text-xs ${
                  isMe
                    ? 'bg-[#1a242a] border-[#d4a017]/50'
                    : 'border-transparent hover:bg-[#162d2d]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className={`w-5 text-center font-bold ${isMe ? 'text-[#d4a017]' : 'text-[#667a76]'}`}>
                    #{i + 1}
                  </span>
                  <span className="font-semibold text-[#e8efe8]">{e.name || e.userId.slice(0, 8)}</span>
                </div>
                <span className={`font-mono font-bold ${isMe ? 'text-[#d4a017]' : 'text-[#cbd5e1]'}`}>
                  {e.points} pts
                </span>
              </div>
            )
          })}
          {myIndex >= 0 && entries.length > 0 && (
            <div className="mt-2 pt-2 border-t border-[#234040]/50 flex items-center gap-2 text-[10px] text-[#d4a017]">
              <span>Your position</span>
              <span className="font-bold">#{myIndex + 1}</span>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

// ---------- Fan chat ----------

function FanChat({ user, messages, setMessages }: { user: User | null; messages: { id: string; userId: string; userName: string; text: string; createdAt: string }[]; setMessages: React.Dispatch<React.SetStateAction<{ id: string; userId: string; userName: string; text: string; createdAt: string }[]>> }) {
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    fetchChat()
      .then((data) => {
        setMessages((data.messages || []).reverse())
      })
      .catch(() => {
        // best-effort
      })
  }, [])

  const scrollBottom = () => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }

  useEffect(() => {
    scrollBottom()
  }, [messages])

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!user || !input.trim()) return
    setError(null)
    setSending(true)
    try {
      const body = await sendChatMessage(input.trim())
      setInput('')
      setMessages((prev) => [body.message, ...prev])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message')
    } finally {
      setSending(false)
    }
  }

  return (
    <section className="border border-[#234040] bg-[#112121] rounded-xl p-4 flex flex-col min-h-0">
      <div className="flex items-center justify-between mb-3 flex-shrink-0">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#9aa7a0]">Fan chat</h2>
        <span className="text-[10px] text-[#667a76]">{messages.length}</span>
      </div>
      <div className="flex-1 overflow-y-auto pr-1 space-y-2.5 min-h-0" ref={scrollRef}>
        {messages.length === 0 ? (
          <div className="h-24 flex items-center justify-center text-[#667a76] text-xs">
            No messages yet
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`flex gap-2 text-xs ${
              m.userId === user?.id ? 'flex-row-reverse' : ''
            }`}>
              <div className={`max-w-[80%] break-words p-2 rounded-lg ${
                m.userId === user?.id ? 'bg-[#162d2d] text-[#e8efe8]' : 'bg-[#1a242a] text-[#cbd5e1]'
              }`}>
                <p>{m.text}</p>
                <span className="text-[9px] mt-1 block opacity-60">{m.userName}</span>
              </div>
            </div>
          ))
        )}
      </div>
      {!user ? (
        <div className="flex-shrink-0 mt-3 rounded-lg bg-[#162d2d] border border-[#234040] p-3">
          <p className="text-xs text-[#e8efe8] mb-2">Log in to join the chat.</p>
          <Button onClick={() => window.dispatchEvent(new Event('open-auth'))} className="w-full text-xs">
            Log in / Sign up
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSend} className="flex-shrink-0 mt-3 flex gap-2">
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Say something…"
            disabled={sending}
          />
          <Button variant="primary" type="submit" disabled={sending || !input.trim()} className="px-3">
            Send
          </Button>
          {error && <span className="text-[10px] text-[#f5b7b1] self-end">{error}</span>}
        </form>
      )}
    </section>
  )
}

// ---------- Ask the Match ----------

function AskMatch({ user }: { user: User | null }) {
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleAsk = async (e: React.FormEvent, q: string) => {
    e.preventDefault()
    if (!user) {
      setError('Log in to ask the match.')
      return
    }
    if (!q.trim()) return
    setAsking(true)
    setError(null)
    try {
      const body = await askMatch(q.trim())
      setAnswer(typeof body.answer === 'string' ? body.answer : 'No answer returned.')
      setQuestion('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ask failed')
    } finally {
      setAsking(false)
    }
  }

  const latestAnswer = answer

  return (
    <section className="border border-[#234040] bg-[#112121] rounded-xl p-4 flex flex-col min-h-0">
      <div className="flex items-center justify-between mb-3 flex-shrink-0">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#9aa7a0]">Ask the Match</h2>
      </div>

      <div className="flex gap-1.5 mb-3 flex-shrink-0">
        {ASK_SUGGESTIONS.map((q) => (
          <button
            key={q}
            onClick={(e) => {
              e.preventDefault()
              if (!user) {
                setError('Log in to ask the match.')
                return
              }
              setAsking(true)
              setError(null)
              askMatch(q)
                .then((b) => setAnswer(typeof b.answer === 'string' ? b.answer : 'No answer returned.'))
                .catch((err) => setError(err instanceof Error ? err.message : 'Ask failed'))
                .finally(() => setAsking(false))
            }}
            className="flex-1 rounded border border-[#234040] bg-[#162d2d] px-3 py-2 text-[11px] text-[#9aa7a0] text-left hover:border-[#d4a017] hover:text-[#e8efe8] transition-colors"
          >
            {q}
          </button>
        ))}
      </div>

      <div className="flex-shrink-0 rounded-lg bg-[#162d2d] border border-[#234040]/50 p-3 mb-3">
        <p className="text-[10px] uppercase tracking-wider text-[#667a76] mb-1.5">
          AI commentary unavailable
        </p>
        <p className="text-xs text-[#9aa7a0] leading-relaxed">
          No real LLM is configured for this match. The /ask endpoint returns template responses only — not AI-generated answers.
        </p>
      </div>

      {latestAnswer && (
        <div className="mb-3 rounded-lg border border-[#234040] bg-[#1a242a] p-3">
          <span className="text-[10px] uppercase tracking-wider text-[#9aa7a0] block mb-1">Template response</span>
          <p className="text-sm text-[#e8efe8] leading-relaxed">{latestAnswer}</p>
        </div>
      )}

      {error && <p className="mb-2 text-[10px] text-[#f5b7b1]">{error}</p>}

      <form onSubmit={(e) => handleAsk(e, question)} className="flex-shrink-0 flex gap-2">
        <Input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about the match…"
          disabled={!user || asking}
        />
        <Button variant="primary" type="submit" disabled={!user || asking || !question.trim()} className="px-3">
          {asking ? 'Asking…' : 'Ask'}
        </Button>
      </form>
      {!user && (
        <p className="mt-2 text-[10px] text-[#9aa7a0]">Log in to ask questions about the match.</p>
      )}
    </section>
  )
}

// ---------- Auth modal ----------

function AuthModal({
  isOpen,
  mode,
  setMode,
  onClose,
  onAuthSuccess,
  onAuthError,
  onAuthStart,
  authStatus,
  authError,
}: {
  isOpen: boolean
  mode: AuthMode
  setMode: (m: AuthMode) => void
  onClose: () => void
  onAuthSuccess: (user: User) => void
  onAuthError: (message: string) => void
  onAuthStart: () => void
  authStatus: 'idle' | 'submitting' | 'success' | 'error'
  authError: string | null
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')

  if (!isOpen) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    onAuthStart()
    try {
      const result = mode === 'login' ? await loginUser(email, password) : await signupUser(email, password, name)
      onAuthSuccess(result.user)
    } catch (err) {
      onAuthError(err instanceof Error ? err.message : 'Authentication failed')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-sm p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-bold text-[#e8efe8]">{mode === 'login' ? 'Log in' : 'Sign up'}</h2>
          <button onClick={onClose} className="text-[#667a76] hover:text-[#e8efe8]">&times;</button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3">
          <label className="text-[10px] uppercase tracking-wider text-[#667a76] block">Email</label>
          <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required />
          <label className="text-[10px] uppercase tracking-wider text-[#667a76] block">Password</label>
          <Input value={password} onChange={(e) => setPassword(e.target.value)} type="password" placeholder="••••••••" required minLength={8} />
          {mode === 'signup' && (
            <>
              <label className="text-[10px] uppercase tracking-wider text-[#667a76] block">Name</label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" required />
            </>
          )}
          {authError && <p className="text-[10px] text-[#f5b7b1]">{authError}</p>}
          <Button variant="primary" type="submit" disabled={authStatus === 'submitting'} className="w-full">
            {authStatus === 'submitting' ? 'Submitting…' : mode === 'login' ? 'Log in' : 'Sign up'}
          </Button>
          <p className="text-[10px] text-[#9aa7a0] text-center">
            {mode === 'login' ? "Don't have an account?" : 'Already have an account?'} {' '}
            <button
              type="button"
              onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}
              className="text-[#d4a017] font-semibold hover:underline"
            >
              {mode === 'login' ? 'Sign up' : 'Log in'}
            </button>
          </p>
        </form>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default function Home() {
  // Match state
  const [match, setMatch] = useState<{ id: string; name: string; status: string } | null>(null)
  const [scoreboard, setScoreboard] = useState<Scoreboard | null>(null)
  const [currentCycle, setCurrentCycle] = useState<number | null>(null)
  const [currentInnings, setCurrentInnings] = useState<number | null>(null)
  const [currentOver, setCurrentOver] = useState<number | null>(null)
  const [openForPredictions, setOpenForPredictions] = useState<number | null>(null)
  const [balls, setBalls] = useState<Ball[]>([])
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([])

  // UI state
  const [wsStatus, setWsStatus] = useState<WSStatus>('connecting')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Auth state
  const [user, setUser] = useState<User | null>(null)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [authMode, setAuthMode] = useState<AuthMode>('login')
  const [authStatus, setAuthStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle')
  const [authError, setAuthError] = useState<string | null>(null)
  const [restoringSession, setRestoringSession] = useState(true)

  // Fan chat messages
  const [messages, setMessages] = useState<{ id: string; userId: string; userName: string; text: string; createdAt: string }[]>([])

  // View / prediction state
  const [activeView, setActiveView] = useState<View>('match')
  const [myPrediction, setMyPrediction] = useState<{ cycle: number; innings: number; over: number; bucket: Bucket } | null>(null)
  const [predictionStatus, setPredictionStatus] = useState<'idle' | 'submitting' | 'submitted' | 'error'>('idle')
  const [predictionError, setPredictionError] = useState<string | null>(null)

  // WS refs
  const wsRef = useRef<WebSocket | null>(null)
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastSeqRef = useRef(0)
  const reconnectAttemptsRef = useRef(0)
  const historyFetchRef = useRef(false)

  // ---------------------------------------------------------------------------
  // Initial load & Session restoration
  // ---------------------------------------------------------------------------

  useEffect(() => {
    let cancelled = false

    async function restore() {
      try {
        const me = await fetchMe()
        if (cancelled) return
        if (me) {
          setUser(me.user)
        }
      } catch {
        // best-effort
      } finally {
        if (!cancelled) setRestoringSession(false)
      }
    }

    async function load() {
      try {
        setLoading(true)
        const data = await fetchMatchState()
        if (cancelled) return
        setMatch(data.match)
        setScoreboard(data.scoreboard)
        setCurrentCycle(data.currentCycle)
        setCurrentInnings(data.currentInnings)
        setCurrentOver(data.currentOver)
        setOpenForPredictions(data.openForPredictions)

        const leaderboardData = await fetchLeaderboard()
        if (cancelled) return
        setLeaderboard(leaderboardData.leaderboard)

        if (!historyFetchRef.current) {
          historyFetchRef.current = true
          try {
            const historyData = await fetchBallsSince(0)
            if (cancelled) return
            const historyBalls = (historyData.balls || []) as Ball[]
            if (historyBalls.length > 0) {
              setBalls(historyBalls.sort((a, b) => a.seq - b.seq))
              lastSeqRef.current = historyBalls[historyBalls.length - 1].seq
            }
          } catch {
            // best-effort
          }
        }

        setError(null)
      } catch (err) {
        if (cancelled) return
        setError(err instanceof Error ? err.message : 'Failed to load match')
      } finally {
        if (cancelled) return
        setLoading(false)
      }
    }

    restore()
    load()
    return () => { cancelled = true }
  }, [])

  // Restore prediction when user or openForPredictions changes
  useEffect(() => {
    if (!user || openForPredictions == null || currentInnings == null) {
      setMyPrediction(null)
      return
    }

    let cancelled = false
    fetchMyPrediction(currentInnings, openForPredictions)
      .then((data) => {
        if (cancelled) return
        setMyPrediction(data?.prediction || null)
      })
      .catch(() => {})

    return () => { cancelled = true }
  }, [user, currentInnings, openForPredictions])

  // ---------------------------------------------------------------------------
  // WebSocket
  // ---------------------------------------------------------------------------

  const connectWS = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return
    const apiBase = API_BASE.replace(/^https?:\/\//, '')
    const protocol = API_BASE.startsWith('https') ? 'wss:' : 'ws:'
    const url = `${protocol}//${apiBase}/ws?matchId=${MATCH_ID}`
    setWsStatus('connecting')
    const ws = new WebSocket(url)
    wsRef.current = ws

    ws.onopen = () => {
      setWsStatus('connected')
      reconnectAttemptsRef.current = 0
      if (lastSeqRef.current > 0) {
        fetchBallsSince(lastSeqRef.current)
          .then((data) => {
            const missed = (data.balls || []) as Ball[]
            if (missed.length > 0) {
              setBalls((prev) => {
                const existing = new Set(prev.map((b) => b.seq))
                const merged = [...prev, ...missed.filter((m) => !existing.has(m.seq))]
                merged.sort((a, b) => a.seq - b.seq)
                return merged
              })
              lastSeqRef.current = Math.max(lastSeqRef.current, missed[missed.length - 1].seq)
            }
          })
          .catch(() => {})
      }
    }

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as WSMessage
        handleWSMessage(msg)
      } catch (err) {
        console.error('Failed to parse WS message:', err)
      }
    }

    ws.onclose = () => {
      setWsStatus('disconnected')
      scheduleReconnect()
    }
    ws.onerror = () => ws.close()
  }, [MATCH_ID])

  const scheduleReconnect = useCallback(() => {
    if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current)
    const delay = Math.min(1000 * 2 ** reconnectAttemptsRef.current, 30000)
    reconnectAttemptsRef.current += 1
    setWsStatus('reconnecting')
    reconnectTimeoutRef.current = setTimeout(() => connectWS(), delay)
  }, [connectWS])

  const handleWSMessage = useCallback((msg: WSMessage) => {
    switch (msg.type) {
      case 'ball': {
        const ball = msg as unknown as Ball & { scoreboard: Scoreboard }
        setBalls((prev) => {
          const exists = prev.some((b) => b.seq === ball.seq)
          if (exists) return prev
          const next = [...prev, ball]
          next.sort((a, b) => a.seq - b.seq)
          return next
        })
        lastSeqRef.current = Math.max(lastSeqRef.current, ball.seq)
        setScoreboard(ball.scoreboard)
        setCurrentCycle(ball.cycle)
        setCurrentInnings(ball.innings)
        setCurrentOver(ball.over)
        break
      }
      case 'commentary': {
        const c = msg as { seq: number; text: string }
        setBalls((prev) => {
          const idx = prev.findIndex((b) => b.seq === c.seq)
          if (idx === -1) return prev
          const next = [...prev]
          next[idx] = { ...next[idx], commentary: c.text }
          return next
        })
        break
      }
      case 'over_start': {
        const os = msg as { cycle: number; innings: 1 | 2; over: number; openForPredictions: number }
        setCurrentCycle(os.cycle)
        setCurrentInnings(os.innings)
        setCurrentOver(os.over)
        setOpenForPredictions(os.openForPredictions)
        break
      }
      case 'over_end': {
        const oe = msg as { cycle: number; innings: 1 | 2; over: number; actualBucket: Bucket; runs: number }
        setCurrentCycle(oe.cycle)
        setCurrentInnings(oe.innings)
        setCurrentOver(oe.over)
        break
      }
      case 'innings_end': {
        setOpenForPredictions(null)
        break
      }
      case 'cycle_start': {
        setCurrentCycle(msg.cycle)
        setCurrentInnings(msg.innings)
        break
      }
      case 'chat': {
        const c = msg as { id: string; userId: string; userName: string; text: string; createdAt: string }
        setMessages((prev) => [c, ...prev.slice(0, 99)])
        break
      }
      case 'leaderboard_update': {
        setLeaderboard((msg as { entries: LeaderboardEntry[] }).entries)
        break
      }
      default:
        break
    }
  }, [])

  useEffect(() => {
    connectWS()
    return () => {
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current)
      if (wsRef.current) wsRef.current.close()
    }
  }, [connectWS])

  useEffect(() => {
    const onOpenAuth = () => setAuthModalOpen(true)
    window.addEventListener('open-auth', onOpenAuth)
    return () => window.removeEventListener('open-auth', onOpenAuth)
  }, [])

  const handlePlacePrediction = useCallback(
    async (bucket: Bucket) => {
      if (!user || !currentInnings || openForPredictions == null) return
      setPredictionStatus('submitting')
      setPredictionError(null)
      try {
        const result = await submitPrediction(currentInnings, openForPredictions, bucket)
        setPredictionStatus('submitted')
        setMyPrediction({ cycle: result.cycle, innings: result.innings, over: result.over, bucket: result.bucket })
      } catch (err) {
        setPredictionStatus('error')
        setPredictionError(err instanceof Error ? err.message : 'Prediction failed')
      }
    },
    [user, currentInnings, openForPredictions]
  )

  const handleAuthSuccess = useCallback((u: User) => {
    setUser(u)
    setAuthModalOpen(false)
    setAuthStatus('idle')
    setAuthError(null)
  }, [])

  const handleAuthError = useCallback((message: string) => {
    setAuthError(message)
    setAuthStatus('error')
  }, [])

  const handleLogout = useCallback(async () => {
    try {
      await logoutUser()
      setUser(null)
      setMyPrediction(null)
      setPredictionStatus('idle')
      setPredictionError(null)
    } catch {
      // ignore
    }
  }, [])

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (loading || restoringSession) {
    return (
      <div className="min-h-screen bg-[#0b1616] text-[#e8efe8] flex items-center justify-center">
        <div className="flex flex-col items-center gap-2">
          <div className="w-8 h-8 border-2 border-[#d4a017] border-t-transparent rounded-full animate-spin" />
          <span className="text-sm text-[#9aa7a0]">{loading ? 'Loading match…' : 'Restoring session…'}</span>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="min-h-screen bg-[#0b1616] text-[#e8efe8] flex flex-col items-center justify-center p-6">
        <h2 className="text-sm font-bold text-[#c0392b] mb-2">Unable to load match</h2>
        <p className="text-xs text-[#9aa7a0] text-center mb-4">{error}</p>
        <Button onClick={() => window.location.reload()} className="px-4 py-2">
          Retry
        </Button>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#0b1616] text-[#e8efe8] font-sans antialiased selection:bg-[#d4a017] selection:text-[#0a1616]">
      <Header
        wsStatus={wsStatus}
        user={user}
        onLogin={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
        activeView={activeView}
        setActiveView={setActiveView}
      />

      <main className="max-w-6xl mx-auto px-4 py-6">
        {activeView === 'match' && (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left: scoreboard + commentary */}
              <div className="lg:col-span-7 space-y-6">
                {scoreboard && <ScoreboardCard scoreboard={scoreboard} />}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <LiveCommentary balls={balls} />
                  <RecentDeliveries balls={balls} />
                </div>
              </div>

              {/* Right: predictions + ask + leaderboard */}
              <div className="lg:col-span-5 space-y-6">
                <PredictionPanel
                  openForPredictions={openForPredictions}
                  currentInnings={currentInnings}
                  myPrediction={myPrediction}
                  predictionStatus={predictionStatus}
                  predictionError={predictionError}
                  user={user}
                  onSubmit={handlePlacePrediction}
                />
                <AskMatch user={user} />
                <LeaderboardPanel entries={leaderboard} userId={user?.id ?? null} />
              </div>
            </div>
          </>
        )}

        {activeView === 'predictions' && (
          <div className="space-y-6">
            <PredictionPanel
              openForPredictions={openForPredictions}
              currentInnings={currentInnings}
              myPrediction={myPrediction}
              predictionStatus={predictionStatus}
              predictionError={predictionError}
              user={user}
              onSubmit={handlePlacePrediction}
            />
            <LeaderboardPanel entries={leaderboard} userId={user?.id ?? null} />
          </div>
        )}

        {activeView === 'chat' && <FanChat user={user} messages={messages} setMessages={setMessages} />}

        {activeView === 'ask' && <AskMatch user={user} />}
      </main>

      <AuthModal
        isOpen={authModalOpen}
        mode={authMode}
        setMode={setAuthMode}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={handleAuthSuccess}
        onAuthError={handleAuthError}
        onAuthStart={() => setAuthStatus('submitting')}
        authStatus={authStatus}
        authError={authError}
      />
    </div>
  )
}
