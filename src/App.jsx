import { useEffect, useMemo, useState } from 'react'
import { LogOut, RefreshCw, CheckCircle2, AlertCircle, Clock, MapPin } from 'lucide-react'
import {
  clearSession,
  getActiveSessions,
  getAttendanceRecord,
  getCurrentAccount,
  getMarkType,
  getStudentProfile,
  markAttendance,
  parseDevice,
  restoreSession,
  signIn,
} from './api'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/utils'

function formatDate(value) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return d.toLocaleString()
}

function sessionStatus(session, record) {
  const now = Date.now()
  const start = session.startCodeExpiry ? new Date(session.startCodeExpiry).getTime() : 0
  const end = session.endCodeExpiry ? new Date(session.endCodeExpiry).getTime() : 0
  const startActive = start > now
  const endActive = end > now
  const markType = getMarkType(session, record)
  if (markType === 'START') return { label: 'Start code active', variant: 'default' }
  if (markType === 'END') return { label: 'End code active', variant: 'default' }
  if (record?.allMarked) return { label: 'Marked', variant: 'secondary' }
  if (startActive || endActive) return { label: 'Active window', variant: 'outline' }
  return { label: 'Inactive', variant: 'outline' }
}

function LocationBlock({ session }) {
  const location = session?.location || session?.venue || session?.room || session?.locationName
  const lat = session?.latitude ?? session?.lat ?? session?.location?.latitude ?? session?.location?.lat
  const lng = session?.longitude ?? session?.lng ?? session?.location?.longitude ?? session?.location?.lng
  const hasCoords = lat != null && lng != null
  if (!location && !hasCoords) return null
  return (
    <div className="flex items-start gap-2 text-sm text-muted-foreground">
      <MapPin className="mt-0.5 size-4 shrink-0" />
      <div>
        <div>{typeof location === 'string' ? location : JSON.stringify(location)}</div>
        {hasCoords && <div className="text-xs">{String(lat)}, {String(lng)}</div>}
      </div>
    </div>
  )
}

function initials(profile, account) {
  const name = profile?.firstname || profile?.name || account?.name || account?.email || '?'
  return String(name)
    .split(/[\s.@_]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || '?'
}

export default function App() {
  const [booting, setBooting] = useState(true)
  const [auth, setAuth] = useState(null)
  const [account, setAccount] = useState(null)
  const [profile, setProfile] = useState(null)
  const [device, setDevice] = useState(null)
  const [selectedDevice, setSelectedDevice] = useState('')
  const [sessions, setSessions] = useState([])
  const [records, setRecords] = useState({})
  const [selectedSessionId, setSelectedSessionId] = useState('')
  const [code, setCode] = useState('')
  const [loadingSessions, setLoadingSessions] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [cooldownUntil, setCooldownUntil] = useState(0)
  const [notice, setNotice] = useState(null)
  const [loginForm, setLoginForm] = useState({ reference: '', username: '', password: '' })
  const [loginLoading, setLoginLoading] = useState(false)

  const selectedSession = useMemo(() => sessions.find((s) => s.$id === selectedSessionId) || null, [sessions, selectedSessionId])
  const selectedRecord = selectedSession ? records[selectedSession.$id] : null
  const markType = selectedSession ? getMarkType(selectedSession, selectedRecord) : null
  const cooldownActive = cooldownUntil > Date.now()

  useEffect(() => {
    if (!cooldownActive) return
    const t = setInterval(() => { if (Date.now() >= cooldownUntil) setCooldownUntil(0) }, 250)
    return () => clearInterval(t)
  }, [cooldownActive, cooldownUntil])

  async function loadData() {
    setLoadingSessions(true)
    setNotice(null)
    try {
      const acc = await getCurrentAccount()
      setAccount(acc)
      const student = await getStudentProfile()
      setProfile(student)
      const d = parseDevice(student.device)
      setDevice(d)
      setSelectedDevice(d?.deviceName || 'default')
      const active = await getActiveSessions(student)
      setSessions(active)
      const first = active[0]?.$id || ''
      setSelectedSessionId((prev) => prev && active.some(s => s.$id === prev) ? prev : first)
      const recEntries = await Promise.all(active.map(async (s) => [s.$id, await getAttendanceRecord(s.$id, student.$id).catch(() => null)]))
      const nextRecords = Object.fromEntries(recEntries)
      setRecords(nextRecords)
      const markable = active.find((s) => getMarkType(s, nextRecords[s.$id]))
      const fallback = active[0]?.$id || ''
      setSelectedSessionId((prev) => {
        if (prev && active.some((s) => s.$id === prev) && getMarkType(active.find((s) => s.$id === prev), nextRecords[prev])) return prev
        return markable?.$id || fallback
      })
    } catch (e) {
      setNotice({ type: 'error', text: e.message || 'Failed to load data' })
    } finally {
      setLoadingSessions(false)
    }
  }

  useEffect(() => {
    (async () => {
      try {
        const session = await restoreSession()
        if (session) {
          setAuth(session)
          await loadData()
        }
      } finally {
        setBooting(false)
      }
    })()
  }, [])

  async function handleLogin(e) {
    e.preventDefault()
    setLoginLoading(true)
    setNotice(null)
    try {
      const session = await signIn({
        reference: loginForm.reference,
        username: loginForm.username,
        password: loginForm.password,
      })
      setAuth(session)
      await loadData()
    } catch (err) {
      setNotice({ type: 'error', text: err.message || 'Login failed' })
    } finally {
      setLoginLoading(false)
    }
  }

  function handleLogout() {
    clearSession()
    setAuth(null)
    setAccount(null)
    setProfile(null)
    setDevice(null)
    setSelectedDevice('')
    setSessions([])
    setRecords({})
    setSelectedSessionId('')
    setCode('')
    setNotice(null)
  }

  async function handleMark(e) {
    e.preventDefault()
    if (!selectedSession || !profile) return
    if (!code.trim()) { setNotice({ type: 'error', text: 'Enter verification code.' }); return }
    if (!markType) { setNotice({ type: 'error', text: 'No active code window to mark for this session.' }); return }
    if (submitting || Date.now() < cooldownUntil) return

    setSubmitting(true)
    setNotice(null)
    try {
      const { result } = await markAttendance({
        sessionId: selectedSession.$id,
        userId: profile.$id,
        code,
        markType,
      })
      if (result.success) {
        setNotice({ type: 'success', text: result.message || 'Attendance marked. Awaiting lecturer approval.' })
        setCode('')
        setCooldownUntil(Date.now() + 2500)
        const rec = await getAttendanceRecord(selectedSession.$id, profile.$id).catch(() => null)
        setRecords((prev) => {
          const next = { ...prev, [selectedSession.$id]: rec }
          const nextMarkable = sessions.find((s) => getMarkType(s, next[s.$id]))
          if (nextMarkable) setSelectedSessionId(nextMarkable.$id)
          return next
        })
      } else {
        const msg = result.message || 'Failed to mark attendance'
        setNotice({ type: 'error', text: msg })
        if (/too many requests|429/i.test(msg)) setCooldownUntil(Date.now() + 15000)
      }
    } catch (err) {
      const msg = err?.message || 'Failed to mark attendance'
      setNotice({ type: 'error', text: msg })
      if (err?.code === 429 || /too many requests/i.test(msg)) setCooldownUntil(Date.now() + 15000)
    } finally {
      setSubmitting(false)
    }
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center">
        <div className="text-sm text-muted-foreground">Loading...</div>
      </div>
    )
  }

  if (!auth) {
    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-4">
        <Card className="w-full max-w-sm border-border">
          <CardHeader>
            <CardTitle className="text-lg tracking-tight">Sign in</CardTitle>
            <CardDescription>Convinient attendance marking</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-4" onSubmit={handleLogin}>
              <div className="grid gap-2">
                <Label htmlFor="reference">Reference number</Label>
                <Input
                  id="reference"
                  value={loginForm.reference}
                  onChange={(e) => setLoginForm({ ...loginForm, reference: e.target.value })}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="21107349"
                  required
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="username">Username</Label>
                <Input
                  id="username"
                  value={loginForm.username}
                  onChange={(e) => setLoginForm({ ...loginForm, username: e.target.value })}
                  autoComplete="username"
                  placeholder="bagymang"
                  required
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  placeholder="************"
                  value={loginForm.password}
                  onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                  autoComplete="current-password"
                  required
                />
              </div>
              {notice && (
                <Alert variant={notice.type === 'error' ? 'destructive' : 'default'}>
                  <AlertDescription>{notice.text}</AlertDescription>
                </Alert>
              )}
              <Button type="submit" className="w-full" disabled={loginLoading}>
                {loginLoading ? 'Signing in...' : 'Sign in'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    )
  }

  const displayName = profile?.firstname ? [profile.firstname, profile.lastname].filter(Boolean).join(' ') : (account?.name || account?.email || 'Student')
  const usernameEmail = loginForm.username
    ? (loginForm.username.includes('@') ? loginForm.username : `${loginForm.username}@st.knust.edu.gh`)
    : ''
  const displayEmail = usernameEmail || account?.email || ''

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
          <div className="text-md font-bold tracking-tight">AttendAss</div>

          <DropdownMenu>
            <DropdownMenuTrigger render={<button className="outline-none" />}>
              <Avatar className="size-8 rounded-none after:rounded-none">
                <AvatarFallback className="rounded-none text-xs">{initials(profile, account)}</AvatarFallback>
              </Avatar>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuGroup>
                <DropdownMenuLabel className="font-normal">
                  <div className="flex flex-col space-y-2">
                    <p className="font-semibold leading-none">{displayName}</p>
                    {displayEmail && <p className="text-xs leading-none text-muted-foreground">{displayEmail}</p>}
                  </div>
                </DropdownMenuLabel>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={loadData} disabled={loadingSessions}>
                <RefreshCw className="size-4" />
                Refresh
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleLogout} variant="destructive">
                <LogOut className="size-4" />
                Logout
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <main className="mx-auto max-w-6xl p-4 md:p-6">
        {notice && (
          <Alert variant={notice.type === 'error' ? 'destructive' : 'default'} className="mb-4">
            {notice.type === 'error' ? <AlertCircle className="size-4" /> : <CheckCircle2 className="size-4" />}
            <AlertDescription>{notice.text}</AlertDescription>
          </Alert>
        )}

        <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
          <Card className="border-border">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Active sessions</CardTitle>
              <CardDescription>{loadingSessions ? 'Loading...' : `${sessions.length} session${sessions.length === 1 ? '' : 's'}`}</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {loadingSessions ? (
                <div className="px-6 pb-6 text-sm text-muted-foreground">Loading sessions...</div>
              ) : sessions.length === 0 ? (
                <div className="px-6 pb-6 text-sm text-muted-foreground">No active sessions found.</div>
              ) : (
                <div className="max-h-[60vh] overflow-auto border-t border-border">
                  {sessions.map((s) => {
                    const rec = records[s.$id]
                    const st = sessionStatus(s, rec)
                    const selected = selectedSessionId === s.$id
                    return (
                      <button
                        key={s.$id}
                        onClick={() => setSelectedSessionId(s.$id)}
                        className={cn(
                          'w-full border-b border-border px-6 py-4 text-left transition-colors hover:bg-muted/50',
                          selected && 'bg-muted'
                        )}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium">{s.courses?.name || s.courses?.courseCode || 'Course'}</div>
                            <div className="mt-0.5 text-xs text-muted-foreground">
                              {s.courses?.courseCode || ''}{s.semester?.SemesterId ? ` · Sem ${s.semester.SemesterId}` : ''}
                            </div>
                          </div>
                          <Badge variant={st.variant} className="shrink-0">{st.label}</Badge>
                        </div>
                        <div className="mt-3 grid gap-1 text-xs text-muted-foreground">
                          <div className="flex items-center gap-1.5"><Clock className="size-3" />Start: {formatDate(s.startCodeExpiry)}</div>
                          <div className="flex items-center gap-1.5"><Clock className="size-3" />End: {formatDate(s.endCodeExpiry)}</div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="border-border">
            <CardHeader className="pb-4">
              <CardTitle className="text-base">Mark attendance</CardTitle>
              <CardDescription>
                {selectedSession ? (selectedSession.courses?.name || selectedSession.courses?.courseCode || 'Selected session') : 'Select a session to continue'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!selectedSession ? (
                <div className="text-sm text-muted-foreground">Select a session from the list.</div>
              ) : (
                <form onSubmit={handleMark} className="grid gap-5">
                  <div className="grid gap-3 border border-border p-4 text-sm">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div>
                        <div className="text-xs text-muted-foreground">Session</div>
                        <div className="font-mono text-xs break-all">{selectedSession.$id}</div>
                      </div>
                      <div>
                        <div className="text-xs text-muted-foreground">Detected mark type</div>
                        <div className="font-medium">{markType || 'None'}</div>
                      </div>
                      <div>
                        <div className="text-xs text-muted-foreground">Start window ends</div>
                        <div>{formatDate(selectedSession.startCodeExpiry)}</div>
                      </div>
                      <div>
                        <div className="text-xs text-muted-foreground">End window ends</div>
                        <div>{formatDate(selectedSession.endCodeExpiry)}</div>
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-muted-foreground">Record</div>
                      <div>{selectedRecord ? `start=${!!selectedRecord.sessionStartMarked}, end=${!!selectedRecord.sessionEndMarked}, all=${!!selectedRecord.allMarked}` : 'No record found'}</div>
                    </div>
                    <LocationBlock session={selectedSession} />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="grid gap-2">
                      <Label>Device</Label>
                      <Select value={selectedDevice} onValueChange={setSelectedDevice}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Select device" />
                        </SelectTrigger>
                        <SelectContent>
                          {device ? (
                            <SelectItem value={device.deviceName || 'default'}>
                              {device.deviceName || 'Unknown device'}{device.manufacturer ? ` (${device.manufacturer})` : ''}
                            </SelectItem>
                          ) : (
                            <SelectItem value="default">No device found</SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="grid gap-2">
                      <Label htmlFor="code">Verification code</Label>
                      <Input
                        id="code"
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        placeholder="Enter code"
                        autoComplete="one-time-code"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <Button type="submit" disabled={submitting || !markType || cooldownActive}>
                      {submitting ? 'Submitting...' : cooldownActive ? `Wait ${Math.ceil((cooldownUntil - Date.now()) / 1000)}s` : `Submit ${markType || 'attendance'}`}
                    </Button>
                    {!markType && <span className="text-xs text-muted-foreground">No active mark window.</span>}
                  </div>
                </form>
              )}
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  )
}
