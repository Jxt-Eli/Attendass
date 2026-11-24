# Probes / Verification Checklist

This frontend is built from static analysis of the deployed web client. The items below must be verified with real HTTP requests against the live backend when an active session is available.

Use a test account you control. Do **not** commit secrets, session tokens, or personal data.

## Environment

- Web app: `https://knuststudentsattendance.vercel.app`
- Appwrite endpoint: `https://cloud.appwrite.io/v1`
- Appwrite project: `667188de001cc82d279d`
- Database: `6679c719003d18f612b8`
- Auth API: `https://attendancenative-5666318dddb9.herokuapp.com`
- Mark function: `67996bb5002a9141d501`

## Common headers for Appwrite HTTP probes

```http
X-Appwrite-Project: 667188de001cc82d279d
Content-Type: application/json
X-Appwrite-Session: <session-secret-from-signin-mobile>
```

For SDK-style JSON requests, Appwrite also accepts `X-Appwrite-Response-Format` depending on SDK; plain REST with session header should work for verification.

## 1) Auth - `signin-mobile`

**Probe**
```bash
curl -sS -X POST 'https://attendancenative-5666318dddb9.herokuapp.com/api/auth/signin-mobile' \
  -H 'Content-Type: application/json' \
  -d '{"reference":"<REFERENCE_NUMBER>","email":"<USERNAME>@st.knust.edu.gh","password":"<PASSWORD>"}'
```

**Confirm**
- Exact required identity fields: `reference`, `email`, username format, and whether reference is the numeric reference number.
- Deployed client built `email` as `<reference>@st.knust.edu.gh`, but user reports reference-in-email does not work; verify actual contract.
- Response shape: `success`, `session`, `session.secret`, `session.expire`, any user/profile fields.
- Error shapes for bad password, unknown user, rate limit, locked account.
- CORS headers for browser use from local/dev origin.
- Token/session TTL and refresh behavior.

## 2) Appwrite account

**Probe**
```bash
curl -sS 'https://cloud.appwrite.io/v1/account' \
  -H 'X-Appwrite-Project: 667188de001cc82d279d' \
  -H 'X-Appwrite-Session: <SESSION_SECRET>'
```

**Confirm**
- Account fields available (`$id`, email, name, etc.).
- 401 behavior when session expired/invalid.

## 3) Student profile

**Probe**
```bash
curl -sS -X GET 'https://cloud.appwrite.io/v1/databases/6679c719003d18f612b8/tablesdb/6679d4fd001d39778df9/rows?queries[]=...' \
  -H 'X-Appwrite-Project: 667188de001cc82d279d' \
  -H 'X-Appwrite-Session: <SESSION_SECRET>'
```

> The exact TablesDB REST path/query encoding should be verified against the Appwrite version in use. If TablesDB REST differs, use the Web SDK and capture network.

**Confirm**
- Student document schema: `$id`, `accountId`, `firstname`, `yeargroup`, `classgroup`, `classes`, `device`.
- `device` format: JSON string? array? object? fields (`deviceName`, `manufacturer`, `modelName`, id/platform).
- Whether selecting `classes.*`, `classes.department.*` works as seen in client.
- Which field is the canonical student/user ID for mark execution (`student.$id` assumed).

## 4) Settings / academic year

**Probe**
- Read `settingsCollectionId=app_settings`, document `global`.

**Confirm**
- `yearShiftMonths` exists and type.
- Any other settings affecting session visibility/marking.

## 5) Active sessions (critical)

**Probe**
- Query `sessionCollectionId=6679d5870032d6cdb218` for the logged-in student's class/course/yeargroup.
- Repeat with expanded selects:

```text
["*","courses.*","semester.*"]
["*","courses.*","semester.*","location.*"]
```

**Confirm**
- Full session schema.
- **Location data**: is it scalar on session, relation to `locationCollectionId`, or absent?
- Location field names/shape: name, venue, building, room, campus, lat/lng, radius, address, etc.
- Time fields: `startCodeExpiry`, `endCodeExpiry`, timezone/format.
- Active-window semantics: inclusive/exclusive, server time source.
- Any geofence/radius/distance fields used by backend.
- Course/semester relationship shapes.
- Whether `select=*` includes all needed fields.

## 6) Attendance record

**Probe**
- Query `recordCollectionId=6679d57900173160b52f` by `session` and `students`.

**Confirm**
- Schema: `sessionStartMarked`, `sessionEndMarked`, `allMarked`, status, timestamps, approval state.
- How to determine which mark type is allowed.
- Whether records are per session+student unique.

## 7) Mark execution (critical)

**Probe**
```bash
curl -sS -X POST 'https://cloud.appwrite.io/v1/functions/67996bb5002a9141d501/executions' \
  -H 'X-Appwrite-Project: 667188de001cc82d279d' \
  -H 'X-Appwrite-Session: <SESSION_SECRET>' \
  -H 'Content-Type: application/json' \
  -d '{
    "body": "{\"sessionId\":\"<SESSION_ID>\",\"userId\":\"<STUDENT_ID>\",\"code\":\"<CODE>\",\"markType\":\"START\",\"platform\":\"web\",\"device\":\"\",\"location\":null}",
    "async": false
  }'
```

**Confirm**
- Actual `responseBody` JSON schema for success/failure.
- Whether `userId` is student doc ID, account ID, or other.
- Accepted `markType` values (`START`/`END` confirmed in client; verify others).
- Whether `device` and `location` are validated/required.
- If location is required, expected format (coords, geojson, lat/lng, accuracy).
- Error cases: invalid code, expired window, already marked, wrong class, geofence fail, device mismatch, 401, 429.
- Rate-limit behavior and retry-after headers/body.

## 8) Realtime

**Probe**
- Subscribe to session/record/student/device-request channels with Appwrite Realtime.

**Confirm**
- Event payload shape.
- Whether marking/approval updates arrive quickly enough to avoid polling.
- Connection/auth constraints for browser clients.

## 9) Rate limits / safety

**Probe carefully**
- Repeat mark/login/profile calls at low frequency and observe 429/headers.
- Check `Retry-After` or equivalent response fields.

**Confirm**
- Per-endpoint rate limits.
- Whether function execution has separate limits.
- Safe polling interval if realtime is unavailable.

## 10) CORS / browser constraints

**Confirm**
- `signin-mobile` allows browser requests from dev/prod origins.
- Appwrite endpoints allow browser requests with project/session headers (expected yes).
- Any preflight/custom header restrictions.

## Findings template

Copy this section when probing:

```md
### Probe: <name>
- Date:
- Endpoint:
- Request:
- Status:
- Response headers:
- Response body shape:
- Notes:
- UI impact:
```
