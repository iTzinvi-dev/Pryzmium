<div align="center">
  <img src="public/icon.svg" alt="Pryzmium Logo" width="84" height="84" />

  # Pryzmium

  **Autonomous AI Agent Workspace Powered by Pryzm 1 with Live Activity Tracking & Human-in-the-Loop Governance**

  [![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
  [![React](https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
  [![Express](https://img.shields.io/badge/Express-Server_Gateway-231F1D?style=flat-square&logo=express&logoColor=white)](https://expressjs.com/)
  [![Firebase](https://img.shields.io/badge/Firebase-Auth_%26_Firestore-D97757?style=flat-square&logo=firebase&logoColor=white)](https://firebase.google.com/)
  [![PWA](https://img.shields.io/badge/PWA-Ready-B84B30?style=flat-square)](public/manifest.json)
</div>

---

## Overview

**Pryzmium** is a full-stack autonomous AI workspace built around **Pryzm 1** — our flagship unified adaptive intelligence designed for frontier software engineering, UI architecture, deep research, editorial writing, and real-world workspace automation. Pryzmium pairs a plugin agent harness with live step-by-step visibility, **6-digit email OTP verification**, **cryptographic token storage**, **per-user quota protection**, and **human-in-the-loop confirmation gates**.

---

## Introducing Pryzm 1

**Pryzm 1** is Pryzmium's default unified AI model engineered to adapt automatically to every task in a single seamless experience:

- **Adaptive Multi-Domain Intelligence**: Automatically tunes reasoning depth, context management, and response structure across software engineering, UI/frontend design, deep research & security auditing, editorial writing, and everyday workspace automation.
- **High-Reliability Continuity**: Built-in server-side resilience and automatic retry handling keep long coding and research sessions responsive without manual switching.
- **Live Web Grounding**: Seamlessly verifies up-to-date 2026 facts and citations when prompts require live information or URL context.
- **Smart Context Compression**: Automatically summarizes older conversation turns and bulky tool outputs while preserving recent turns so long threads stay fast and accurate.
- **Plugin Agent Harness**: Session logs, prompt assembly, guarded tool pipelines, todo/plan collaboration, skills, scratch files, and bounded subagents, adapted from the MIT-licensed DeepSeek Harness architecture.
- **MiniMax-Style Coding Agent**: Dedicated `glob`, `grep`, `read`, `edit`, `write`, and `bash` tools, batched `run_code` reads, plan mode, and explore/worker/verifier delegation over a per-user coding workspace.

---

## Core Capabilities

### 1. Live AI Activity & Tool Execution Window
- **Real-Time Progress Streaming (SSE)**: Watch exactly what the AI is doing in real time — understanding your request, planning, reasoning, searching live web sources, invoking workspace tools, or pausing for confirmation — via `POST /api/chat/stream`.
- **Collapsible Reasoning & Step Timeline**: Every completed assistant message stores a compact `"Thought for X.Xs"` disclosure so you can inspect the reasoning steps and tool actions taken.
- **Temporary Run Memory (Local + Firebase Sync)**: Live and recent activity runs are persisted in TTL-bounded temporary memory with owner-scoped Firestore cloud sync (`users/{uid}/chats/{chatId}/activityRuns/{runId}`) and automatic cleanup.

### 2. Real-World Tool Execution & Workspace Connectors
Pryzmium executes live actions across external APIs and Google Workspace on your behalf:
- **Gmail**: Search, read, draft, reply, archive, label, and send with approval.
- **Google Calendar**: List, free/busy, create, update, and cancel events with approval.
- **Google Drive, Docs, Sheets, Keep, Contacts, Tasks, YouTube**: Search and read workspace data; writes pause for confirmation.
- **Coding Workspace**: `glob`, `grep`, `read`, `edit`, `write`, and sandboxed `bash`.
- **GitHub, Notion, Slack, Outlook**: Connect with an access token, then search or write with confirmation.
- **Live Web Search & Google Maps Grounding**: Retrieve verified live web citations and real-world place details.
- **Persistent Workspace Notes**: Save, search, and manage structured notes and research artifacts inside your workspace.

### 3. Human-in-the-Loop Action Governance
- **Server-Signed Confirmation Gates**: High-impact write and destructive actions (such as sending emails or creating calendar events) pause execution and render an interactive confirmation card (`ConfirmActionCard`) displaying the exact canonical JSON payload, SHA-256 argument hash, and HMAC-SHA256 server signature before execution.
- **Server-Authoritative Pending Actions**: The Express gateway writes pending actions and audit log entries with `firebase-admin`. Browser clients can read their own records, but they cannot create, update, or delete them.
- **Single-Use Confirmation Nonces**: `/api/actions/confirm` atomically consumes the pending action and HMAC nonce in Firestore so a signed card cannot be replayed across serverless isolates.
- **Verifiable Audit Trail**: Every tool invocation, risk classification (`read`, `write`, `destructive`), latency measurement, and outcome (`success`, `paused_for_confirm`, `executed`, `rejected`, or `error`) is recorded in your private Audit Log.

### 4. Email OTP Verification Gate
- **6-Digit Inbox Challenge**: After Email/Password or Google sign-in, Pryzmium sends a 6-digit code through Resend. The workspace, `/api/chat*`, and Firestore writes stay locked until the code is verified.
- **Hashed, Short-Lived Codes**: The server stores only an HMAC-SHA256 hash, a 10-minute expiry, and an attempt counter. Five failed attempts lock the code. Resend is limited by a 60-second cooldown plus per-email and per-IP rate limits.
- **Verified Session Claims**: A successful verify marks the Firebase user `emailVerified: true` and sets the custom claim `{ otpVerified: true }`. Firestore rules and the API gateway require both claims before any user data is readable or writable.
- **No Extra Prompt After OTP**: Once `otpVerified` is present on a refreshed ID token, later sign-ins continue without another challenge.

### 5. Enterprise-Grade Quota & Rate-Cap Management
- **24-Hour Fair-Use Rate Caps**: Tracks daily request and token budgets with automatic reset at `00:00 UTC`.
- **Visual Quota Overview**: Interactive usage bars in the Profile & Governance view with automated threshold warnings before a workflow is interrupted.
- **Sliding-Window Protection**: Server-side IP + UID burst protection with structured `Retry-After` headers.

---

## Security Boundaries

| Boundary | How Pryzmium Enforces It |
| :--- | :--- |
| **No Client-Side API Key Exposure** | All model inference keys live exclusively on the Express backend (`server.ts`). The browser never receives or stores server secrets. |
| **No Unconsented External Mutations** | Write and destructive tools cannot execute silently; the user must explicitly approve or reject the signed action card. |
| **No Plaintext OAuth Token Storage** | Google OAuth tokens are encrypted with **AES-256-GCM** (`src/lib/security/crypto.ts`) and stripped before any client profile response. |
| **Email OTP Before Workspace Access** | Email/Password and Google users must complete a 6-digit OTP challenge. Unverified sessions receive `403 EMAIL_NOT_VERIFIED` on chat, confirm, connector, and workspace routes. |
| **Strict Request Authentication** | Protected endpoints (`/api/chat`, `/api/chat/stream`, `/api/runs/*`, `/api/tools/*`, `/api/audit-logs`, `/api/user/*`) verify either an `HttpOnly` HMAC-SHA256 session cookie or a Firebase RS256 ID token, and require `email_verified` plus `otpVerified`. |
| **SSRF & Injection Protection** | Server-side fetch guards block `localhost`, cloud metadata endpoints (`169.254.169.254`), private RFC1918 networks, and non-HTTPS schemes; external tool outputs are isolated as untrusted data. |
| **Owner-Only Firestore Rules** | Hardened `firestore.rules` require `email_verified == true` and `otpVerified == true`, enforce owner isolation and schema validation, and deny client writes to `pendingActions` and `auditLog`. |
| **Durable Server State** | Production uses `firebase-admin` Firestore for OTP records, HITL nonces, quotas, shares, consent, and encrypted connector tokens. Local `/tmp` fallback is allowed only outside production. |
| **Zero Data Monetization** | Conversations, notes, and audit logs are never sold or shared with advertisers. Chats and pending actions can be wiped via **Revoke & Delete My Data**. Audit logs are append-only. |

---

## System Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                           Pryzmium Client (React 19)                    │
│  ┌──────────────────────┐  ┌───────────────────┐  ┌──────────────────┐  │
│  │  Chat & Live Activity│  │ Slide-Out Drawer  │  │ Governance, Audit│  │
│  │  Timeline + HitL UI  │  │  Navigation Menu  │  │ & Settings Views │  │
│  └──────────┬───────────┘  └─────────┬─────────┘  └────────┬─────────┘  │
└─────────────┼────────────────────────┼─────────────────────┼────────────┘
              │ SSE Stream / REST      │                     │
              │ Firebase JWT / Cookie  ▼                     ▼
┌─────────────┴───────────────────────────────────────────────────────────┐
│                       Pryzmium Security Gateway (Express)               │
│  • Firebase RS256 JWT & HttpOnly HMAC-SHA256 Session Verification       │
│  • Email OTP Gate, otpVerified Claim Check & Durable Firestore Store    │
│  • Per-IP / Per-UID Rate Limiter & Temporary Run Memory Store           │
│  • AES-256-GCM Token Crypto, Signed HitL Gates & SSRF Fetch Guard       │
└─────────────┬──────────────────────────────────────────────┬────────────┘
              │                                              │
              ▼                                              ▼
┌──────────────────────────────────────┐    ┌─────────────────────────────┐
│          Pryzm 1 Engine              │    │   Workspace & Live Tools    │
│  • Adaptive Task Planning            │    │  • Gmail / Calendar API     │
│  • Plugin Harness Turn/Step Loop     │    │  • Drive / Docs / Tasks API │
│  • Live Web Grounding & Resilience   │    │  • Web Search & Maps API    │
└──────────────────────────────────────┘    └─────────────────────────────┘
```

---

## Repository Structure

```text
.
├── public/
│   ├── favicon.svg                      # Adaptive light/dark vector favicon
│   ├── icon.svg                         # 512x512 PWA vector application icon
│   └── manifest.json                    # Progressive Web App manifest
├── src/
│   ├── components/
│   │   ├── AgentActivityTimeline.tsx    # Live SSE activity & completed reasoning timeline
│   │   ├── AuditLogView.tsx             # Verifiable tool execution history
│   │   ├── ChatErrorBanner.tsx          # Structured error recovery UI
│   │   ├── ConfirmActionCard.tsx        # Human-in-the-loop approval prompt
│   │   ├── OtpVerificationPanel.tsx     # 6-digit email OTP verification screen
│   │   ├── ConnectionsView.tsx          # Google Workspace OAuth & tool status
│   │   ├── GovernanceView.tsx           # Profile, 24h rate caps, and data wipe
│   │   ├── LegalSecurityModal.tsx       # Compliance & policy gate
│   │   ├── ModelSelectorModal.tsx       # Workspace model selector
│   │   ├── CodingWorkspaceView.tsx      # Per-user coding workspace file, todo, and plan browser
│   │   └── PryzmiumLogo.tsx             # Two-tone typographic brand wordmark
│   ├── harness/                         # Plugin agent harness plus MiniMax-style coding tools
│   ├── lib/
│   │   ├── agent/loop.ts                # Compatibility entry that runs the plugin harness
│   │   ├── firebase/
│   │   │   ├── client.ts                # Firebase Auth, Firestore & Google OAuth
│   │   │   └── activity-memory.ts       # Local + Firestore temporary run memory sync
│   │   ├── models/registry.ts           # Pryzm 1 & allowlisted model engine registry
│   │   ├── network/chat-client.ts       # Resilient SSE & fetch client with abort support
│   │   ├── security/
│   │   │   ├── auth-verify.ts           # Server-side Firebase JWT & session verifier
│   │   │   ├── crypto.ts                # AES-256-GCM encryption & HMAC signing
│   │   │   ├── errors.ts                # Standardized error taxonomy (AppError)
│   │   │   ├── otp.ts                   # 6-digit OTP generation, hashing, and checks
│   │   │   └── ratelimit.ts             # Burst & 24h sliding-window rate limiter
│   │   └── tools/index.ts               # Zod-validated tool schemas & executors
│   ├── server/
│   │   ├── durable-store.ts             # firebase-admin Firestore durable server store
│   │   ├── otp-mail.ts                  # Resend delivery for verification codes
│   │   └── orchestrator/
│   │       ├── activityStore.ts         # Server-side TTL temporary run memory store
│   │       ├── contextCompressor.ts     # Conversation & tool output context compactor
│   │       ├── nonLlmRouter.ts          # Low-latency intent & HitL classifier
│   │       └── searchGrounding.ts       # Live 2026 web search grounding service
│   ├── types/agent.ts                   # Core TypeScript interfaces
│   ├── App.tsx                          # Main workspace controller & layout
│   ├── index.css                        # Warm editorial & dark theme tokens
│   └── main.tsx                         # Application entry point
├── firestore.rules                      # Hardened owner-only Firestore security rules
├── firebase.json                        # Firebase project wiring for Firestore rules
├── firebase-blueprint.json              # Firestore entity & collection schema blueprint
├── server.ts                            # Express backend proxy, SSE stream & security gateway
└── package.json
```

---

## Getting Started

### 1. Prerequisites
- **Node.js** `>= 22.x` (or **Bun** `>= 1.1`)
- A **Firebase project** with Authentication (Google + Email/Password) and Firestore enabled
- A **Firebase Admin** service account for durable server state and OTP claim updates
- A **Resend** API key and verified from-address for OTP email delivery

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment Variables
Copy `.env.example` to `.env` and populate your private server credentials. See `.env.example` for the full list, including Firebase project settings, `TOKEN_ENCRYPTION_KEY`, model gateway keys, `AI_GLOBAL_KILL_SWITCH`, Firebase Admin credentials (`FIREBASE_SERVICE_ACCOUNT_JSON` or `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`), and OTP mail settings (`RESEND_API_KEY`, `OTP_FROM_EMAIL`):

```bash
cp .env.example .env
```

### 4. Start the Development Server
```bash
npm run dev
```
The full-stack Express + Vite server starts on `http://localhost:3000`.

Deploy Firestore rules after changing `firestore.rules`:

```bash
npx -y firebase-tools@latest deploy --only firestore:rules
```

### 5. Production Build, Type-Check & Tests
```bash
npm run lint
npx eslint .
npm test
npm run build
npm start
```

GitHub Actions runs the same typecheck, ESLint, unit tests, and production build on every push and pull request.

---

## Agent Harness

Pryzmium runs chat turns through `src/harness`, a hosted plugin runtime modeled on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) and raised to the collaboration pattern used by top coding harnesses:

- Everything mounts as a plugin on a shared context: tools, HITL policy, skills, todos, plan mode, scratch files, and subagents.
- The session log is the source of model-visible history for the current turn.
- Tool calls pass through pre-execute policy, timeouts, post-execute wrapping, and untrusted-data isolation.
- Complex work can enter plan mode, keep a todo list, load a skill, write scratch files, or delegate a child task.
- Coding turns use MiniMax Code's agentic style: search before editing, prefer dedicated file tools over bash, batch independent reads, verify before declaring done, and delegate explore/worker/verifier only when a child agent buys a concrete advantage.
- The Code tab shows the current workspace files, todos, and plan after each turn.
- Write and destructive Workspace actions still pause on the signed confirmation card. Coding-workspace edits stay inside the user's sandbox and do not leave the server.

See `third_party/deepseek-harness/NOTICE.md` and `third_party/minimax-code/NOTICE.md` for license attribution.

---

## Security, Privacy & Support

- **Session Lifetime**: `HttpOnly`, `SameSite=Strict`, `Secure` session cookies expire after **7 days** or immediately on sign-out. The session bearer is not stored in `localStorage`.
- **Email OTP**: Verification codes expire after **10 minutes**, allow **5** attempts, and can be resent after **60 seconds**.
- **Usage Counter Reset**: Daily rate counters reset automatically at **00:00 UTC**.
- **Temporary Activity Memory**: Live run activity snapshots automatically expire after **30 minutes**.
- **Data Retention**: Active chats and workspace notes can be cleared immediately via **Clear All Conversations** or **Revoke & Delete My Data**. Audit logs stay append-only.
- **Contact & Issue Reports**: Reach out directly at **contact@itzinvi.tech**.
