'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Ball, Bucket, LeaderboardEntry, Scoreboard, User, WSMessage } from '@krikbuzz/shared'

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:3000'
const MATCH_ID = 'demo'

type WSStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected'
type AuthMode = 'login' | 'signup'

const BUCKET_LABELS: Record<Bucket, string> = {
  '0-5': '0–5 runs',
  '6-10': '6–10 runs',
  '11+': '11+ runs',
}

const RUN_COLORS: Record<number, string> = {
  0: '#94a3b8',
  1: '#22c55e',
  2: '#22c55e',
  3: '#22c55e',
  4: '#3b82f6',
  6: '#ef4444',
}

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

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

async function submitPrediction(token: string, innings: number, over: number, bucket: Bucket) {
  const res = await fetch(`${API_BASE}/api/matches/${MATCH_ID}/predictions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ innings, over, bucket }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = body.error || {}
    throw new Error(err.message || `Prediction failed (${res.status})`)
  }
  return body
}

async function loginUser(email: string, password: string) {
  const res = await fetch(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const body = await res.json()
  if (!res.ok) throw new Error(body.error?.message || 'Login failed')
  return body as { token: string; user: User }
}

async function signupUser(email: string, password: string, name: string) {
  const res = await fetch(`${API_BASE}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, name }),
  })
  const body = await res.json()
  if (!res.ok) throw new Error(body.error?.message || 'Signup failed')
  return body as { token: string; user: User }
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function ScoreboardCard({ scoreboard }: { scoreboard: Scoreboard }) {
  return (
    <div style={scoreboardCardStyle}>
      <div style={scoreboardRowStyle}>
        <div style={statStyle}>
          <div style={statLabelStyle}>Runs</div>
          <div style={statValueStyle}>{scoreboard.runs}</div>
        </div>
        <div style={statStyle}>
          <div style={statLabelStyle}>Wickets</div>
          <div style={statValueStyle}>{scoreboard.wickets}</div>
        </div>
        <div style={statStyle}>
          <div style={statLabelStyle}>Overs</div>
          <div style={statValueStyle}>{scoreboard.overs}</div>
        </div>
        <div style={statStyle}>
          <div style={statLabelStyle}>Run rate</div>
          <div style={statValueStyle}>{scoreboard.runRate.toFixed(1)}</div>
        </div>
      </div>
      <div style={scoreboardBottomStyle}>
        <div style={playerStyle}>
          <div style={playerLabelStyle}>Batter</div>
          <div style={playerNameStyle}>{scoreboard.batter.name}</div>
          <div style={playerStatStyle}>{scoreboard.batter.runs} off {scoreboard.batter.balls} balls</div>
        </div>
        <div style={dividerStyle} />
        <div style={playerStyle}>
          <div style={playerLabelStyle}>Bowler</div>
          <div style={playerNameStyle}>{scoreboard.bowler.name}</div>
          <div style={playerStatStyle}>{scoreboard.bowler.overs} ov · {scoreboard.bowler.runs} runs · {scoreboard.bowler.wickets} wk</div>
        </div>
      </div>
    </div>
  )
}

function BallItem({ ball }: { ball: Ball }) {
  const runColor = RUN_COLORS[ball.runs] ?? '#94a3b8'
  const isWicket = ball.isWicket
  const isExtra = ball.extraType !== 'none'
  return (
    <div style={ballItemStyle}>
      <div style={ballOverStyle}>O{ball.over}.{ball.ballInOver}</div>
      <div style={ballRunsStyle({ color: runColor, isWicket })}>
        {isWicket ? 'W' : ball.runs}
      </div>
      {isExtra && (
        <div style={ballExtraStyle}>{ball.extraType}</div>
      )}
      <div style={ballBatterStyle}>{ball.batter}</div>
      <div style={ballBowlerStyle}>v {ball.bowler}</div>
      {ball.commentary && <div style={ballCommentaryStyle}>{ball.commentary}</div>}
    </div>
  )
}

function CommentaryFeed({ balls }: { balls: Ball[] }) {
  const ordered = [...balls].reverse()
  return (
    <div style={commentaryContainerStyle}>
      <div style={commentaryTitleStyle}>Ball by ball</div>
      {ordered.length === 0 ? (
        <div style={emptyStyle}>No balls yet — waiting for the simulator to start.</div>
      ) : (
        ordered.map((b) => <BallItem key={b.seq} ball={b} />)
      )}
    </div>
  )
}

function PredictionPanel({
  openForPredictions,
  currentInnings,
  myPrediction,
  predictionStatus,
  predictionError,
  token,
  onSubmit,
}: {
  openForPredictions: number | null
  currentInnings: number | null
  myPrediction: { cycle: number; innings: number; over: number; bucket: Bucket } | null
  predictionStatus: 'idle' | 'submitting' | 'submitted' | 'error'
  predictionError: string | null
  token: string | null
  onSubmit: (bucket: Bucket) => void
}) {
  const [bucket, setBucket] = useState<Bucket>('0-5')
  const isOpen = openForPredictions != null && currentInnings != null
  const alreadyPredicted = myPrediction != null

  const handleSubmit = () => {
    if (!token) return
    if (!isOpen || alreadyPredicted) return
    onSubmit(bucket)
  }

  return (
    <div style={predictionCardStyle}>
      <div style={predictionTitleStyle}>Predict the over</div>

      {!token ? (
        <div style={predictionLoginNoticeStyle}>
          <p>Log in or sign up to place predictions.</p>
          <button style={predictionLoginBtnStyle} onClick={() => window.dispatchEvent(new Event('open-auth'))}>
            Log in / Sign up
          </button>
        </div>
      ) : alreadyPredicted ? (
        <div style={predictionSubmittedStyle}>
          <p>✓ Prediction locked: {BUCKET_LABELS[myPrediction!.bucket]} for Over {myPrediction!.over}</p>
          <p style={predictionSubmittedNoteStyle}>Wait for the over to complete to see your score.</p>
        </div>
      ) : !isOpen ? (
        <div style={predictionClosedStyle}>
          <p>Prediction window closed</p>
          <p style={predictionClosedNoteStyle}>The next over will open for prediction shortly.</p>
        </div>
      ) : (
        <>
          <div style={predictionOpenStyle}>
            <p>Over {openForPredictions} is open for prediction</p>
          </div>
          <div style={bucketSelectorStyle}>
            {Object.entries(BUCKET_LABELS).map(([key, label]) => {
              const b = key as Bucket
              return (
                <button
                  key={b}
                  style={bucketBtnStyle(b === bucket)}
                  onClick={() => setBucket(b)}
                >
                  {label}
                </button>
              )
            })}
          </div>
          <button style={predictionSubmitBtnStyle} onClick={handleSubmit} disabled={predictionStatus === 'submitting'}>
            {predictionStatus === 'submitting' ? 'Submitting…' : 'Place prediction'}
          </button>
          {predictionError && <div style={predictionErrorStyle}>{predictionError}</div>}
        </>
      )}
    </div>
  )
}

function LeaderboardPanel({ entries }: { entries: LeaderboardEntry[] }) {
  return (
    <div style={leaderboardCardStyle}>
      <div style={leaderboardTitleStyle}>Leaderboard</div>
      {entries.length === 0 ? (
        <div style={emptyStyle}>No predictions scored yet.</div>
      ) : (
        <div style={leaderboardListStyle}>
          {entries.map((e, i) => (
            <div key={e.userId} style={leaderboardRowStyle}>
              <div style={leaderboardRankStyle}>{i + 1}</div>
              <div style={leaderboardNameStyle}>{e.name || e.userId.slice(0, 8)}</div>
              <div style={leaderboardPointsStyle}>{e.points}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function WsStatusIndicator({ status }: { status: WSStatus }) {
  const color = status === 'connected' ? '#22c55e' : status === 'reconnecting' ? '#f59e0b' : '#ef4444'
  const label = status === 'connected' ? 'Live' : status === 'reconnecting' ? 'Reconnecting…' : 'Disconnected'
  return (
    <div style={wsStatusStyle}>
      <div style={{ ...wsDotStyle, backgroundColor: color }} />
      <span style={wsLabelStyle}>{label}</span>
    </div>
  )
}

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
  onAuthSuccess: (user: User, token: string) => void
  onAuthError: (message: string) => void
  onAuthStart: () => void
  authStatus: 'idle' | 'submitting' | 'success' | 'error'
  authError: string | null
}) {
  // Hooks must come before any early return (React rules of hooks).
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')

  if (!isOpen) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    onAuthStart()
    try {
      if (mode === 'login') {
        const { token, user } = await loginUser(email, password)
        onAuthSuccess(user, token)
      } else {
        const { token, user } = await signupUser(email, password, name)
        onAuthSuccess(user, token)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Authentication failed'
      onAuthError(message)
    }
  }

  return (
    <div style={authBackdropStyle} onClick={onClose}>
      <div style={authModalStyle} onClick={(e) => e.stopPropagation()}>
        <button style={authCloseStyle} onClick={onClose}>&times;</button>
        <h2 style={authHeadingStyle}>{mode === 'login' ? 'Log in' : 'Sign up'}</h2>
        <form onSubmit={handleSubmit} style={authFormStyle}>
          <label style={authLabelStyle}>Email</label>
          <input
            style={authInputStyle}
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <label style={authLabelStyle}>Password</label>
          <input
            style={authInputStyle}
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {mode === 'signup' && (
            <>
              <label style={authLabelStyle}>Name</label>
              <input
                style={authInputStyle}
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </>
          )}
          {authError && <div style={authErrorStyle}>{authError}</div>}
          <button
            style={authSubmitBtnStyle}
            type="submit"
            disabled={authStatus === 'submitting'}
          >
            {authStatus === 'submitting' ? 'Submitting…' : mode === 'login' ? 'Log in' : 'Sign up'}
          </button>
          <p style={authToggleStyle}>
            {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
            <button style={authToggleLinkStyle} type="button" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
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
  const [legalBallsInCurrentOver, setLegalBallsInCurrentOver] = useState(0)
  const [balls, setBalls] = useState<Ball[]>([])
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([])

  // UI state
  const [wsStatus, setWsStatus] = useState<WSStatus>('connecting')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Auth state
  const [token, setToken] = useState<string | null>(() => {
    if (typeof window !== 'undefined') return localStorage.getItem('kb_token')
    return null
  })
  const [user, setUser] = useState<User | null>(null)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [authMode, setAuthMode] = useState<AuthMode>('login')
  const [authStatus, setAuthStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle')
  const [authError, setAuthError] = useState<string | null>(null)

  // Prediction state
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
  // Initial load
  // ---------------------------------------------------------------------------

  useEffect(() => {
    let cancelled = false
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
        setLegalBallsInCurrentOver(data.legalBallsInCurrentOver)

        const leaderboardData = await fetchLeaderboard()
        if (cancelled) return
        setLeaderboard(leaderboardData.leaderboard)

        // Fetch initial ball history from the REST endpoint so the dashboard shows
        // existing balls immediately instead of waiting for the WS replay.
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
            // Best-effort history; WS replay will catch us up on connect.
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
    load()
    return () => { cancelled = true }
  }, [])

  // ---------------------------------------------------------------------------
  // WebSocket connection
  // ---------------------------------------------------------------------------

  const connectWS = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return

    // Derive WS URL from NEXT_PUBLIC_API_BASE so dev works when Next.js and
    // Express run on different ports. Strip http(s)://, swap to ws(s)://.
    const apiBase = API_BASE.replace(/^https?:\/\//, '')
    const protocol = API_BASE.startsWith('https') ? 'wss:' : 'ws:'
    const url = `${protocol}//${apiBase}/ws?matchId=${MATCH_ID}`
    setWsStatus('connecting')

    const ws = new WebSocket(url)
    wsRef.current = ws

    ws.onopen = () => {
      setWsStatus('connected')
      reconnectAttemptsRef.current = 0
      // Fetch missed balls since last known seq
      if (lastSeqRef.current > 0) {
        fetchBallsSince(lastSeqRef.current)
          .then((data) => {
            const missed = (data.balls || []) as Ball[]
            if (missed.length > 0) {
              setBalls((prev) => {
                // Dedup against balls already present (e.g. a live event that
                // arrived while the initial history request was in flight).
                const existing = new Set(prev.map((b) => b.seq))
                const merged = [...prev, ...missed.filter((m) => !existing.has(m.seq))]
                merged.sort((a, b) => a.seq - b.seq)
                return merged
              })
              lastSeqRef.current = Math.max(
                lastSeqRef.current,
                missed[missed.length - 1].seq
              )
            }
          })
          .catch(() => {
            // Silent — replay is best-effort
          })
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

    ws.onerror = () => {
      ws.close()
    }
  }, [MATCH_ID])

  const scheduleReconnect = useCallback(() => {
    if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current)
    const delay = Math.min(1000 * 2 ** reconnectAttemptsRef.current, 30000)
    reconnectAttemptsRef.current += 1
    setWsStatus('reconnecting')
    reconnectTimeoutRef.current = setTimeout(() => {
      connectWS()
    }, delay)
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
        setLegalBallsInCurrentOver(ball.ballInOver)
        // When a ball completes an over, the next over becomes open
        // The server will send over_start separately
        break
      }
      case 'over_start': {
        const overStart = msg as { cycle: number; innings: 1 | 2; over: number; openForPredictions: number }
        setCurrentCycle(overStart.cycle)
        setCurrentInnings(overStart.innings)
        setCurrentOver(overStart.over)
        setOpenForPredictions(overStart.openForPredictions)
        break
      }
      case 'over_end': {
        const overEnd = msg as { cycle: number; innings: 1 | 2; over: number; actualBucket: Bucket; runs: number }
        setCurrentCycle(overEnd.cycle)
        setCurrentInnings(overEnd.innings)
        setCurrentOver(overEnd.over)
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

  // ---------------------------------------------------------------------------
  // Auth persistence
  // ---------------------------------------------------------------------------

  useEffect(() => {
    if (token && typeof window !== 'undefined') {
      localStorage.setItem('kb_token', token)
    } else if (!token && typeof window !== 'undefined') {
      localStorage.removeItem('kb_token')
    }
  }, [token])

  // Listen for open-auth event from PredictionPanel
  useEffect(() => {
    const onOpenAuth = () => setAuthModalOpen(true)
    window.addEventListener('open-auth', onOpenAuth)
    return () => window.removeEventListener('open-auth', onOpenAuth)
  }, [])

  // ---------------------------------------------------------------------------
  // Prediction submission
  // ---------------------------------------------------------------------------

  const handlePlacePrediction = useCallback(
    async (bucket: Bucket) => {
      if (!token || !currentInnings || openForPredictions == null) return
      setPredictionStatus('submitting')
      setPredictionError(null)
      try {
        const result = await submitPrediction(token, currentInnings, openForPredictions, bucket)
        setPredictionStatus('submitted')
        setMyPrediction({
          cycle: result.cycle,
          innings: result.innings,
          over: result.over,
          bucket: result.bucket,
        })
      } catch (err) {
        setPredictionStatus('error')
        setPredictionError(err instanceof Error ? err.message : 'Prediction failed')
      }
    },
    [token, currentInnings, openForPredictions]
  )

  // ---------------------------------------------------------------------------
  // Auth actions
  // ---------------------------------------------------------------------------

  const handleAuthSuccess = useCallback((u: User, token: string) => {
    setUser(u)
    setToken(token)
    setAuthModalOpen(false)
    setAuthStatus('idle')
    setAuthError(null)
  }, [])

  const handleAuthError = useCallback((message: string) => {
    setAuthError(message)
    setAuthStatus('error')
  }, [])

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (loading) {
    return (
      <div style={pageStyle}>
        <div style={loadingStyle}>Loading KrikBuzz Live…</div>
      </div>
    )
  }

  if (error) {
    return (
      <div style={pageStyle}>
        <div style={errorCardStyle}>
          <h2 style={errorHeadingStyle}>Unable to load match</h2>
          <p style={errorMsgStyle}>{error}</p>
          <button style={errorRetryStyle} onClick={() => window.location.reload()}>
            Retry
          </button>
        </div>
      </div>
    )
  }

  return (
    <div style={pageStyle}>
      <header style={headerStyle}>
        <div style={headerTitleStyle}>
          <div style={appNameStyle}>KrikBuzz Live</div>
          <div style={matchSubtitleStyle}>{match?.name || 'Demo Match'} — {match?.status}</div>
        </div>
        <div style={headerRightStyle}>
          <WsStatusIndicator status={wsStatus} />
          {user ? (
            <div style={userGreetingStyle}>Hi, {user.name}</div>
          ) : null}
          {user ? (
            <button style={authBtnStyle} onClick={() => {
              setToken(null)
              setUser(null)
              setMyPrediction(null)
              setPredictionStatus('idle')
              setPredictionError(null)
            }}>
              Log out
            </button>
          ) : (
            <button style={authBtnStyle} onClick={() => setAuthModalOpen(true)}>
              Log in / Sign up
            </button>
          )}
        </div>
      </header>

      <main style={mainStyle}>
        <div style={scoreboardWrapperStyle}>
          {scoreboard && <ScoreboardCard scoreboard={scoreboard} />}
        </div>

        <div style={gridStyle}>
          <div style={commentaryColStyle}>
            <CommentaryFeed balls={balls} />
          </div>
          <div style={sidebarColStyle}>
            <PredictionPanel
              openForPredictions={openForPredictions}
              currentInnings={currentInnings}
              myPrediction={myPrediction}
              predictionStatus={predictionStatus}
              predictionError={predictionError}
              token={token}
              onSubmit={handlePlacePrediction}
            />
            <LeaderboardPanel entries={leaderboard} />
          </div>
        </div>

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
      </main>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Styles (mobile-first, inline)
// ---------------------------------------------------------------------------

const pageStyle: React.CSSProperties = {
  minHeight: '100vh',
  background: '#0f172a',
  color: '#f8fafc',
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, system-ui, sans-serif',
  margin: 0,
  display: 'flex',
  flexDirection: 'column',
}

const headerStyle: React.CSSProperties = {
  background: '#1e293b',
  padding: '1rem 1.5rem',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  borderBottom: '1px solid #334155',
}

const headerTitleStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
}

const appNameStyle: React.CSSProperties = {
  fontSize: '1.5rem',
  fontWeight: '800',
  letterSpacing: '-0.025em',
  background: 'linear-gradient(to right, #22d3ee, #a855f7)',
  WebkitBackgroundClip: 'text',
  WebkitTextFillColor: 'transparent',
}

const matchSubtitleStyle: React.CSSProperties = {
  fontSize: '0.875rem',
  color: '#94a3b8',
}

const headerRightStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '0.75rem',
}

const mainStyle: React.CSSProperties = {
  flex: 1,
  padding: '1rem',
  display: 'flex',
  flexDirection: 'column',
  gap: '1rem',
  maxWidth: '1200px',
  margin: '0 auto',
  width: '100%',
  boxSizing: 'border-box',
}

const scoreboardWrapperStyle: React.CSSProperties = {
  width: '100%',
}

const scoreboardCardStyle: React.CSSProperties = {
  background: '#1e293b',
  border: '1px solid #334155',
  borderRadius: '12px',
  padding: '1.5rem',
}

const scoreboardRowStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(4, 1fr)',
  gap: '1rem',
  marginBottom: '1rem',
}

const statStyle: React.CSSProperties = {
  background: '#0f172a',
  padding: '0.75rem',
  borderRadius: '8px',
  border: '1px solid #334155',
}

const statLabelStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  textTransform: 'uppercase',
  letterSpacing: '0.05em',
  color: '#94a3b8',
  marginBottom: '0.25rem',
}

const statValueStyle: React.CSSProperties = {
  fontSize: '1.5rem',
  fontWeight: '700',
  color: '#f8fafc',
}

const scoreboardBottomStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '1rem',
}

const playerStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '0.25rem',
  flex: 1,
}

const dividerStyle: React.CSSProperties = {
  width: '1px',
  background: '#334155',
  height: '40px',
}

const playerLabelStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  color: '#94a3b8',
  textTransform: 'uppercase',
  letterSpacing: '0.05em',
}

const playerNameStyle: React.CSSProperties = {
  fontSize: '1rem',
  fontWeight: '600',
  color: '#f8fafc',
}

const playerStatStyle: React.CSSProperties = {
  fontSize: '0.875rem',
  color: '#cbd5e1',
}

const gridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr',
  gap: '1rem',
}

const commentaryColStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
}

const sidebarColStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '1rem',
}

const commentaryContainerStyle: React.CSSProperties = {
  background: '#1e293b',
  border: '1px solid #334155',
  borderRadius: '12px',
  padding: '1rem',
  display: 'flex',
  flexDirection: 'column',
  minHeight: '300px',
}

const commentaryTitleStyle: React.CSSProperties = {
  fontSize: '1rem',
  fontWeight: '700',
  marginBottom: '0.75rem',
  color: '#f8fafc',
}

const ballItemStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '0.75rem',
  padding: '0.6rem 0',
  borderBottom: '1px solid #334155',
  fontSize: '0.9rem',
}

const ballOverStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  fontWeight: '700',
  color: '#22d3ee',
  minWidth: '34px',
}

const ballRunsStyle = ({ color, isWicket }: { color: string; isWicket: boolean }): React.CSSProperties => ({
  fontSize: '1.25rem',
  fontWeight: '800',
  color: isWicket ? '#ef4444' : color,
  minWidth: '24px',
  textAlign: 'center',
})

const ballExtraStyle: React.CSSProperties = {
  fontSize: '0.7rem',
  fontWeight: '700',
  background: '#334155',
  color: '#94a3b8',
  padding: '1px 6px',
  borderRadius: '4px',
  minWidth: '20px',
  textAlign: 'center',
}

const ballBatterStyle: React.CSSProperties = {
  flex: 1,
  color: '#cbd5e1',
  fontSize: '0.85rem',
}

const ballBowlerStyle: React.CSSProperties = {
  color: '#64748b',
  fontSize: '0.8rem',
  minWidth: '70px',
}

const ballCommentaryStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  color: '#94a3b8',
  fontStyle: 'italic',
  marginLeft: 'auto',
  marginRight: '0.5rem',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  maxWidth: '200px',
}

const emptyStyle: React.CSSProperties = {
  padding: '2rem',
  color: '#94a3b8',
  textAlign: 'center',
  fontSize: '0.9rem',
}

const predictionCardStyle: React.CSSProperties = {
  background: '#1e293b',
  border: '1px solid #334155',
  borderRadius: '12px',
  padding: '1.25rem',
}

const predictionTitleStyle: React.CSSProperties = {
  fontSize: '1rem',
  fontWeight: '700',
  marginBottom: '0.75rem',
  color: '#f8fafc',
}

const predictionLoginNoticeStyle: React.CSSProperties = {
  padding: '1rem',
  background: '#0f172a',
  borderRadius: '8px',
  color: '#94a3b8',
  fontSize: '0.9rem',
  display: 'flex',
  flexDirection: 'column',
  gap: '0.5rem',
}

const predictionLoginBtnStyle: React.CSSProperties = {
  background: '#22d3ee',
  color: '#0f172a',
  border: 'none',
  borderRadius: '6px',
  padding: '0.5rem 1rem',
  fontWeight: '700',
  fontSize: '0.9rem',
  cursor: 'pointer',
  alignSelf: 'flex-start',
}

const predictionSubmittedStyle: React.CSSProperties = {
  padding: '1rem',
  background: '#064e3b',
  borderRadius: '8px',
  color: '#d1fae5',
  fontSize: '0.9rem',
}

const predictionSubmittedNoteStyle: React.CSSProperties = {
  fontSize: '0.8rem',
  color: '#86efac',
  marginTop: '0.25rem',
}

const predictionClosedStyle: React.CSSProperties = {
  padding: '1rem',
  background: '#3f1313',
  borderRadius: '8px',
  color: '#fecaca',
  fontSize: '0.9rem',
}

const predictionClosedNoteStyle: React.CSSProperties = {
  fontSize: '0.8rem',
  color: '#fca5a5',
  marginTop: '0.25rem',
}

const predictionOpenStyle: React.CSSProperties = {
  fontSize: '0.875rem',
  fontWeight: '600',
  color: '#22d3ee',
  marginBottom: '0.75rem',
}

const bucketSelectorStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(3, 1fr)',
  gap: '0.5rem',
  marginBottom: '0.75rem',
}

const bucketBtnStyle = (active: boolean): React.CSSProperties => ({
  background: active ? '#22d3ee' : '#0f172a',
  color: active ? '#0f172a' : '#cbd5e1',
  border: active ? 'none' : '1px solid #334155',
  borderRadius: '6px',
  padding: '0.5rem',
  fontWeight: '700',
  fontSize: '0.85rem',
  cursor: 'pointer',
})

const predictionSubmitBtnStyle: React.CSSProperties = {
  background: '#22c55e',
  color: '#ffffff',
  border: 'none',
  borderRadius: '6px',
  padding: '0.6rem',
  fontWeight: '700',
  fontSize: '0.95rem',
  cursor: 'pointer',
  width: '100%',
}

const predictionErrorStyle: React.CSSProperties = {
  marginTop: '0.5rem',
  fontSize: '0.8rem',
  color: '#f87171',
}

const leaderboardCardStyle: React.CSSProperties = {
  background: '#1e293b',
  border: '1px solid #334155',
  borderRadius: '12px',
  padding: '1rem',
}

const leaderboardTitleStyle: React.CSSProperties = {
  fontSize: '1rem',
  fontWeight: '700',
  marginBottom: '0.75rem',
  color: '#f8fafc',
}

const leaderboardListStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '0.5rem',
}

const leaderboardRowStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  padding: '0.5rem 0.75rem',
  background: '#0f172a',
  borderRadius: '6px',
  border: '1px solid #334155',
}

const leaderboardRankStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  color: '#94a3b8',
}

const leaderboardNameStyle: React.CSSProperties = {
  flex: 1,
  margin: '0 0.75rem',
  fontSize: '0.9rem',
  color: '#cbd5e1',
}

const leaderboardPointsStyle: React.CSSProperties = {
  fontWeight: '700',
  color: '#22d3ee',
  fontSize: '0.95rem',
}

const wsStatusStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '0.5rem',
  background: '#0f172a',
  border: '1px solid #334155',
  borderRadius: '6px',
  padding: '0.25rem 0.75rem',
  fontSize: '0.8rem',
}

const wsDotStyle: React.CSSProperties = {
  width: '8px',
  height: '8px',
  borderRadius: '50%',
}

const wsLabelStyle: React.CSSProperties = {
  color: '#cbd5e1',
  fontWeight: '500',
}

const userGreetingStyle: React.CSSProperties = {
  fontSize: '0.875rem',
  color: '#cbd5e1',
}

const authBtnStyle: React.CSSProperties = {
  background: '#334155',
  color: '#f8fafc',
  border: '1px solid #475569',
  borderRadius: '6px',
  padding: '0.4rem 0.8rem',
  fontSize: '0.85rem',
  cursor: 'pointer',
}

const loadingStyle: React.CSSProperties = {
  padding: '3rem',
  color: '#94a3b8',
  fontSize: '1.1rem',
}

const errorCardStyle: React.CSSProperties = {
  padding: '2rem',
  textAlign: 'center',
}

const errorHeadingStyle: React.CSSProperties = {
  fontSize: '1.25rem',
  marginBottom: '0.5rem',
  color: '#f8fafc',
}

const errorMsgStyle: React.CSSProperties = {
  color: '#94a3b8',
  marginBottom: '1rem',
}

const errorRetryStyle: React.CSSProperties = {
  background: '#22d3ee',
  color: '#0f172a',
  border: 'none',
  borderRadius: '6px',
  padding: '0.5rem 1rem',
  fontWeight: '700',
  cursor: 'pointer',
}

// Auth modal styles
const authBackdropStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'rgba(0, 0, 0, 0.6)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 50,
}

const authModalStyle: React.CSSProperties = {
  background: '#1e293b',
  border: '1px solid #334155',
  borderRadius: '12px',
  padding: '1.5rem',
  width: '90vw',
  maxWidth: '400px',
  maxHeight: '90vh',
  overflow: 'auto',
}

const authCloseStyle: React.CSSProperties = {
  position: 'absolute',
  top: '0.75rem',
  right: '1rem',
  background: 'transparent',
  border: 'none',
  color: '#94a3b8',
  fontSize: '1.5rem',
  cursor: 'pointer',
  lineHeight: '1',
}

const authHeadingStyle: React.CSSProperties = {
  marginTop: 0,
  marginBottom: '1rem',
  fontSize: '1.25rem',
  color: '#f8fafc',
}

const authFormStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '0.75rem',
}

const authLabelStyle: React.CSSProperties = {
  fontSize: '0.8rem',
  color: '#94a3b8',
}

const authInputStyle: React.CSSProperties = {
  width: '100%',
  padding: '0.5rem',
  background: '#0f172a',
  border: '1px solid #334155',
  borderRadius: '6px',
  color: '#f8fafc',
  fontSize: '0.9rem',
  boxSizing: 'border-box',
}

const authErrorStyle: React.CSSProperties = {
  fontSize: '0.8rem',
  color: '#f87171',
  marginBottom: '0.5rem',
}

const authSubmitBtnStyle: React.CSSProperties = {
  background: '#22d3ee',
  color: '#0f172a',
  border: 'none',
  borderRadius: '6px',
  padding: '0.6rem',
  fontWeight: '700',
  fontSize: '0.95rem',
  cursor: 'pointer',
}

const authToggleStyle: React.CSSProperties = {
  fontSize: '0.8rem',
  color: '#94a3b8',
  textAlign: 'center',
  marginTop: '0.5rem',
}

const authToggleLinkStyle: React.CSSProperties = {
  color: '#22d3ee',
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  fontWeight: '600',
  padding: 0,
}