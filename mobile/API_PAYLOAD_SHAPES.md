# KNUST Attendance 4.5.2 — API Request/Response Shapes

**Scope:** static review of the shipped Android bundle only. No backend access was used, and no live requests were made for this document.

**Confidence legend**

- **Observed** — directly visible in the decompiled client code.
- **Inferred** — strongly suggested by the code, but the exact shape is not fully reconstructed.
- **SDK standard** — follows the Appwrite SDK/model contract; not app-specific.

> This document is intended for a responsible-disclosure report. It intentionally excludes operational exploit steps.

---

## 1. Transport summary

| Layer | Base URL | Used for |
|---|---|---|
| Custom API | `https://attendancenative-5666318dddb9.herokuapp.com` | Mobile sign-in, session verification |
| Appwrite Cloud | `https://cloud.appwrite.io/v1` | Accounts, database documents, functions, storage |

Appwrite project: `667188de001cc82d279d`
Attendance function ID: `67996bb5002a9141d501`
Forgot-password function ID: `forgotpassword`

---

## 2. Custom API

### 2.1 Sign in (mobile)

**Endpoint:** `POST /api/auth/signin-mobile`

**Request — Observed**

```json
{
  "reference": "string",
  "password": "string"
}
```

`reference` is the student reference/identifier; `password` is the plaintext password over TLS.

**Response — Observed**

```json
{
  "success": true,
  "session": {
    "secret": "string",
    "...": "other Appwrite session fields"
  }
}
```

On failure the client reads `error` (string). On success it reads `success`, then `session.secret`, and stores the whole `session` object locally under `appwriteSession`.

**Client locations:** `decompiled.js:528762` (`signIn`), `528941` (fetch), `528979` (`success` / `error`), `529019` (`session.secret`), `529026` (`storeSession`).

---

### 2.2 Verify session

**Endpoint:** `POST /api/auth/verify-session`

**Request — Inferred**

```json
{
  "sessionId": "string"
}
```

**Response — Observed**

```json
{
  "valid": true
}
```

The client reads only `valid`; any other fields are ignored by this function. On network/parse error it logs and returns `false`.

**Client locations:** `decompiled.js:528511` (`_verifySession`), `528532` (fetch), `528556` (`.json()`), `528565` (`valid`).

---

## 3. Appwrite Functions

Appwrite’s function execution endpoint is:

`POST /v1/functions/{functionId}/executions`

The SDK serializes the app payload into the `body` field.

**“Outer” vs “inner” payload:** these are my terms, not Appwrite terminology. The *outer* payload is the Appwrite execution request envelope (`body`, `async`, `path`, etc.). The *inner* payload is the application JSON that the app stringifies and places inside `body`. The wire format is nested: the inner JSON is a string inside the outer JSON. The backend parses `body` to get the inner object.

### 3.1 Attendance function

**Function ID:** `67996bb5002a9141d501`

**Outer Appwrite request — SDK standard**

```json
{
  "body": "string (JSON-encoded inner payload)",
  "async": false,
  "path": "/",
  "method": "POST",
  "headers": {}
}
```

**Inner payload — Observed**

> [!IMPORTANT]
> Backend prolly doesn't check those integrity tokens cause it shares the same endpoints as the web version
> So I'll just clone our own version of the app or sum.

```json
{
  "sessionId": "string",
  "userId": "string",
  "device": "string (JSON-encoded device list)",
  "code": "string",
  "markType": "START",
  "location": {
    "latitude": 0,
    "longitude": 0
  },
  "danger": false,
  "platform": "android",
  "appVersion": "4.5.2",
  "integrityToken": "string",
  "integrityTs": 0
}
```

`markType` is **not hardcoded**. It is a function argument and can be `START` or `END`; the same payload builder is used for both. The `'START'` string at `decompiled.js:1179598` is a comparison value used to decide whether to request an integrity token, not the value sent in the payload.

For `END`, the `integrityToken` and `integrityTs` keys are omitted entirely. The builder merges an empty object when no token object is supplied.

Notes:

- `markType` is `START` or `END`; the client selects it from the code-expiry window.
- `integrityToken` is requested only for `START` and is added to the payload.
- `integrityToken` is an opaque Google Play Integrity token (classic `requestIntegrityToken` flow), not an app-defined secret. It is produced by the native `RNGooglePlayIntegrity` module.
- The integrity request uses a nonce built from `userId`, `sessionId`, `markType`, and the current timestamp, plus Google Cloud project number `607360117944` (`decompiled.js:1181604–1181627`).
- `integrityTs` is the client’s `Date.now()` value captured immediately before the token request, in milliseconds (`1181604–1181607`, `1181642–1181643`). It is sent alongside the token so the backend can perform a freshness/age check. It is client-controlled, so it is not trustworthy by itself; the token’s own signed timestamp/request hash is the authoritative value.
- `device` is a JSON string containing the device-info array, not a nested object.
- `danger` is carried from the current session/user record to the attendance call.
- The `markStartAttendance` and `markEndAttendance` exports both ultimately call the same `markAttendance` function (`decompiled.js:532504`, `532517`, `531204`). `markStartAttendance` takes 6 arguments and `markEndAttendance` takes 8 and reorders them, but the resulting object shape is the same. The main UI path uses `markAttendance` directly through `useMarkAttendance` (`1105665`, `1105697`).

**Response — Observed**

```json
{
  "success": true,
  "message": "string"
}
```

The client parses the function response body and branches on `success`; it displays `message` on failure. Additional fields may exist.

**Client locations:** `decompiled.js:531204` (`markAttendance`), `531278` (`integrityToken` added), `1179598` (`START`/`END` selection), `1180050` (call site).

---

### 3.2 Forgot password function

**Function ID:** `forgotpassword`

**Inner payload — Observed**

```json
{
  "reference": "string"
}
```

**Response — Inferred**

```json
{
  "success": true,
  "message": "string"
}
```

The client parses `responseBody`, checks `success`, and surfaces `message`.

**Client locations:** `decompiled.js:531144`, `531238`.

---

### 3.3 Play Integrity token acquisition

This is not an app HTTP endpoint; it is a native-module call that produces the `integrityToken` value used above.

**Availability check:** `isPlayIntegrityAvailable()` — if false, the client logs `[Integrity] Play Integrity not available on this device` and returns `null`.

**Native request — Observed**

```text
requestIntegrityToken(
  nonce: string,
  cloudProjectNumber: 607360117944
)
```

The nonce is built from `userId`, `sessionId`, the mark type (`START`), and the current `Date.now()` timestamp, joined with `.` separators. The client does not otherwise transform the returned token.

**Native response — Observed**

```text
string (opaque Play Integrity token)
```

The wrapper then returns:

```json
{
  "token": "string",
  "ts": 0
}
```

`ts` is the same client timestamp captured before the request. On failure or unavailability the wrapper returns `null`, and the attendance payload omits both integrity fields.

**Client locations:** `decompiled.js:1181563` (`_getIntegrityToken`), `1181623` (`requestIntegrityToken`), `1181641` (return object), `1181813` (native wrapper).

---

## 4. Appwrite Database

### 4.1 Standard document envelope — SDK standard

```json
{
  "$id": "string",
  "$createdAt": "ISO-8601",
  "$updatedAt": "ISO-8601",
  "$permissions": [],
  "$databaseId": "string",
  "$collectionId": "string",
  "...": "collection-specific fields"
}
```

### 4.2 Create student document

**Call:** `databases.createDocument(databaseId, collectionId, documentId, data, permissions)`

**Data — Observed + Inferred**

```json
{
  "accountId": "string",
  "firstname": "string",
  "lastname": "string",
  "yeargroup": "string",
  "reference": "string",
  "programme": "string",
  "avatar": "string",
  "email": "string"
}
```

**Client location:** `decompiled.js:528449`.

### 4.3 Update student device/binding data

**Call:** `databases.updateDocument(databaseId, collectionId, documentId, data)`

**Data — Inferred**

```json
{
  "device": "[{\"brand\":\"string\",\"manufacturer\":\"string\",\"modelName\":\"string\",\"deviceName\":\"string\",\"osName\":\"string\",\"osVersion\":\"string\",\"isDevice\":true,\"lastUsed\":\"ISO-8601\"}]",
  "danger": false
}
```

The client stores the device-info array as a JSON string in the student record. Whether `danger` is updated through the same call was not fully confirmed.

**Client locations:** `decompiled.js:528675` (`enforceDeviceBinding`), `1229751` (`handleDeviceCheck`), `532385` (`updateDocument`).

### 4.4 Read/list documents

The app uses `listDocuments` and `getDocument` for sessions, records, courses, lecturers, departments, and related collections. These follow the standard Appwrite request/response contract; collection-specific field names were not exhaustively reconstructed.

**Client locations:** `decompiled.js:531063`, `531525`, `532445`.

---

## 5. Appwrite Storage

Avatar uploads use the standard Appwrite Storage API.

**Call:** `storage.createFile(bucketId, fileId, file)`

**Response — SDK standard**

```json
{
  "$id": "string",
  "bucketId": "string",
  "$createdAt": "ISO-8601",
  "$updatedAt": "ISO-8601",
  "$permissions": [],
  "name": "string",
  "sizeOriginal": 0,
  "mimeType": "string"
}
```

Exact bucket IDs and file-ID strategy were not confirmed.

---

## 6. Security-relevant observations

1. **Security gate is client-side.** `SecurityGate` / `useSecurityCheck` compute root, emulator, ADB, and mock-location flags in JavaScript and only gate the UI (`decompiled.js:1240214`, `1251265`).
2. **Location trust.** The app obtains coordinates via `expo-location` and sends `{ latitude, longitude }` in the attendance payload. The `mocked` flag is checked client-side (`1179974`) and is not tamper-proof.
3. **Boundary check is client-side.** `checkBoundary` performs a haversine distance check with a default 70 m radius (`1102321`). This proves the client-side display/gating path, not the server-side enforcement.
4. **Device binding is client-side.** `handleDeviceCheck` compares device info and calls `updateDocument` from the client (`1229751`). If Appwrite permissions allow the student to write their own record, the binding can be altered client-side.
5. **Play Integrity is present in this build.** `RNGooglePlayIntegrity` is included; `getIntegrityToken` is called for `START` attendance (`1179603`, `1181563`) and the token is sent in the payload (`531278`). The request uses Google Cloud project number `607360117944` and a nonce built from user/session/mark-type/timestamp. Server-side enforcement is unknown.
6. **`integrityTs` is client-controlled.** It is a `Date.now()` value sent next to the token (`531280`). It can support a freshness check but cannot be trusted on its own; the signed token is the authoritative evidence.
7. **OTA updates are enabled.** The app config uses `updates.enabled: true` with `checkAutomatically: ON_LOAD`, so a patched client can be replaced by an OTA bundle unless updates are blocked.

---

## 7. Recommended fixes for the development team

- Validate attendance geofence server-side using the session’s start/end coordinates and radius; never trust a client-computed boundary result.
- Treat the client `mocked` flag, `danger` flag, and device info as untrusted input; recompute or attest server-side.
- Enforce Play Integrity verdicts (`MEETS_DEVICE_INTEGRITY`, app recognition) in the attendance function.
- Move device binding decisions server-side and restrict Appwrite collection permissions so students cannot modify `device` or `danger`.
- Add rate limiting and audit logging for attendance attempts.
- Consider short-lived, server-issued attendance challenges so a captured payload cannot be replayed.

---

## 8. Disclosure note

These findings should be reported to the app owner/KNUST IT with reproduction details kept non-destructive. No live attendance records should be created or altered during validation.
