import { Account, Client, Databases, Functions, Query } from 'appwrite'
import { CONFIG, STORAGE_KEYS } from './config'

const client = new Client()
  .setEndpoint(CONFIG.appwriteUrl)
  .setProject(CONFIG.projectId)

export const account = new Account(client)
export const databases = new Databases(client)
export const functionsApi = new Functions(client)

export function loadStoredSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.session)
    if (!raw) return null
    const session = JSON.parse(raw)
    if (session?.expire && new Date(session.expire) < new Date()) {
      localStorage.removeItem(STORAGE_KEYS.session)
      return null
    }
    if (session?.secret) client.setSession(session.secret)
    return session
  } catch {
    return null
  }
}

export function storeSession(session) {
  localStorage.setItem(STORAGE_KEYS.session, JSON.stringify(session))
  if (session?.secret) client.setSession(session.secret)
}

export function clearSession() {
  localStorage.removeItem(STORAGE_KEYS.session)
  localStorage.removeItem(STORAGE_KEYS.profile)
  try { client.setSession('') } catch {}
}

export async function signIn({ reference, username, password }) {
  const cleanReference = String(reference || '').trim()
  const cleanUsername = String(username || '').trim()
  const email = cleanUsername.includes('@') ? cleanUsername : `${cleanUsername}@st.knust.edu.gh`

  const res = await fetch(`${CONFIG.authApiUrl}/api/auth/signin-mobile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      reference: cleanReference,
      email, // Probe: deployed client used reference@st.knust.edu.gh; user indicates username-based email is required.
      password,
    }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data?.success || !data?.session?.secret) {
    throw new Error(data?.error || data?.message || 'Authentication failed')
  }
  storeSession(data.session)
  await account.get() // verify
  return data.session
}

export async function restoreSession() {
  const session = loadStoredSession()
  if (!session) return null
  try {
    await account.get()
    return session
  } catch (e) {
    // Probe: decide whether to clear on network errors.
    clearSession()
    return null
  }
}

export async function getCurrentAccount() {
  return account.get()
}

export async function getStudentProfile() {
  const acc = await account.get()
  // Probe: client used TablesDB.listRows; SDK Databases.listDocuments used here for compatibility.
  // Verify field names and query behavior.
  const res = await databases.listDocuments(CONFIG.databaseId, CONFIG.studentsCollectionId, [
    Query.equal('accountId', acc.$id),
    Query.select(['*', 'classes.*', 'classes.department.*']),
    Query.limit(1),
  ])
  const student = res.documents?.[0]
  if (!student) throw new Error('Student profile not found')
  return student
}

export function parseDevice(deviceField) {
  if (!deviceField) return null
  try {
    const parsed = typeof deviceField === 'string' ? JSON.parse(deviceField) : deviceField
    return Array.isArray(parsed) ? parsed[0] : parsed
  } catch {
    return null
  }
}

export async function getSettings() {
  try {
    return await databases.getDocument(CONFIG.databaseId, CONFIG.settingsCollectionId, 'global')
  } catch {
    return { yearShiftMonths: 4 }
  }
}

export function getCurrentAcademicYear(yeargroup, yearShiftMonths = 4) {
  if (!yeargroup) return null
  const d = new Date()
  d.setMonth(d.getMonth() + Number(yearShiftMonths || 0))
  return d.getFullYear() - Number(yeargroup) + 1
}

export async function getActiveSessions(student) {
  // Probe: confirm actual class/course shape and session filters.
  const settings = await getSettings()
  const classes = Array.isArray(student.classes) ? student.classes : (student.classes ? [student.classes] : [])
  const yeargroup = student.yeargroup ?? classes[0]?.yeargroup
  const classgroup = student.classgroup ?? classes[0]?.classgroup
  const academicYear = getCurrentAcademicYear(yeargroup, settings.yearShiftMonths ?? 4)
  const matchingClasses = classes.filter((c) => Number(c.year) === Number(academicYear))
  const courseIds = [...new Set(matchingClasses.flatMap((c) => {
    const courses = c.courses || []
    return courses.map((course) => typeof course === 'string' ? course : course.$id).filter(Boolean)
  }))]

  const now = Date.now()
  const sessionLists = await Promise.all(courseIds.map(async (courseId) => {
    try {
      const res = await databases.listDocuments(CONFIG.databaseId, CONFIG.sessionCollectionId, [
        Query.equal('courses', courseId),
        Query.equal('yeargroup', matchingClasses.find(c => (c.courses||[]).some(x => (typeof x==='string'?x:x.$id)===courseId))?.year ?? academicYear),
        Query.equal('classgroup', classgroup),
        Query.select(['*', 'courses.*', 'semester.*']), // Probe: add location.* if relation exists
        Query.orderDesc('$createdAt'),
        Query.limit(100),
      ])
      return res.documents || []
    } catch {
      return []
    }
  }))

  const seen = new Set()
  const sessions = sessionLists.flat().filter((s) => {
    if (!s?.$id || seen.has(s.$id)) return false
    seen.add(s.$id)
    const start = s.startCodeExpiry ? new Date(s.startCodeExpiry).getTime() : 0
    const end = s.endCodeExpiry ? new Date(s.endCodeExpiry).getTime() : 0
    return start > now || end > now
  })
  sessions.sort((a, b) => new Date(b.$createdAt).getTime() - new Date(a.$createdAt).getTime())
  return sessions
}

export async function getAttendanceRecord(sessionId, studentId) {
  const res = await databases.listDocuments(CONFIG.databaseId, CONFIG.recordCollectionId, [
    Query.equal('session', sessionId),
    Query.equal('students', studentId),
    Query.limit(1),
  ])
  return res.documents?.[0] || null
}

export function getMarkType(session, record) {
  const now = Date.now()
  const startActive = session?.startCodeExpiry && new Date(session.startCodeExpiry).getTime() > now
  const endActive = session?.endCodeExpiry && new Date(session.endCodeExpiry).getTime() > now
  if (startActive && !record?.sessionStartMarked) return 'START'
  if (endActive && !record?.sessionEndMarked) return 'END'
  return null
}

export async function markAttendance({ sessionId, userId, code, markType }) {
  const execution = await functionsApi.createExecution(
    CONFIG.markFunctionId,
    JSON.stringify({ sessionId, userId, code: code.trim(), markType, platform: 'web', device: '', location: null }),
    false,
  )
  let parsed = {}
  try { parsed = JSON.parse(execution.responseBody || '{}') } catch {
    parsed = { success: false, message: 'Unexpected response. Please try again.' }
  }
  if (!parsed.success && parsed.message && typeof parsed.message !== 'string') {
    parsed.message = parsed.message?.message || 'Failed to mark attendance'
  }
  return { execution, result: parsed }
}
