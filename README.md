# MyStory — Backend API

NestJS REST API for the MyStory mobile application — an AI-powered children's storybook generator.

---

## Overview

MyStory allows users to create personalized illustrated children's stories using AI. Users define custom characters, choose a visual style and age group, then the backend generates the full story (text + images) asynchronously.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | NestJS 11 |
| Database | PostgreSQL via Prisma ORM |
| Image Generation | Replicate (Flux Dev) |
| Text Generation | OpenAI GPT-4o-mini |
| File Storage | Cloudflare R2 |
| Authentication | JWT (access + refresh tokens), Google OAuth |
| Payments | Apple IAP, Google Play Billing |
| Push Notifications | Expo Push API |
| Voice narration | Fish Audio TTS |
| Scheduling | @nestjs/schedule (cron jobs) |
| Email | Resend |
| Deployment | Railway |

---

## Features

- **Story generation** — AI-generated text and illustrated pages, fire-and-forget with status polling
- **Custom characters** — Human or animal characters with detailed visual descriptions
- **Visual styles** — Classique (cartoon), Watercolor, Manga, Undefined
- **Age groups** — Toddler (2-3), Preschool (4-5), Early School (6-7), School (8+)
- **StoryCoins** — Virtual currency for story creation, refunded on generation failure
- **Subscriptions** — FREE / EXPLORER / ADVENTURER / LEGEND plans (iOS + Android IAP)
- **Groups** — Share stories with family/friends groups, invite system
- **Challenges** — Unlock badges and earn coins by sharing stories
- **Story discovery** — Public feed with favorites
- **Reports** — Flag inappropriate content
- **Notifications** — Push + in-app notification center (story ready/failed, invitations, coins credited), FR/EN, per-user settings
- **Voice narration** — Narrator-only or multi-voice (one voice per character) read-aloud, dialogue split by LLM, audio cached on R2
- **Auth** — Email/password + Google OAuth, forgot password with 6-digit code

---

## Project Structure

```
src/
├── auth/           # JWT auth, OAuth, forgot password
├── user/           # User management, profile
├── profil/         # User profiles
├── story/          # Story CRUD, generation orchestration
├── replicate/      # AI generation (text + images)
├── openai/         # OpenAI GPT wrapper
├── character/      # Custom characters
├── page/           # Story pages
├── subscription/   # IAP subscriptions (iOS + Android)
├── product/        # Consumable products (coin packs)
├── transaction/    # Purchase history
├── group/          # Groups and invitations
├── challenge/      # Achievement system
├── favorite-story/ # Favorites
├── notification/   # Push notifications (Expo), in-app notification center
├── email/          # Transactional emails (Resend)
├── report/         # Content reports
├── r2/             # Cloudflare R2 file storage
├── prisma/         # Prisma service
└── common/         # Guards, decorators, interceptors
```

---

## Getting Started

### Prerequisites

- Node.js 20+
- PostgreSQL database
- Accounts: Replicate, OpenAI, Cloudflare R2, Resend, Fish Audio (optional)

### Installation

```bash
npm install
```

### Environment Variables

Create a `.env` file at the root:

```env
# Database
DATABASE_URL=postgresql://user:password@host:5432/dbname

# JWT
JWT_ACCESS_SECRET=your_access_secret
JWT_REFRESH_SECRET=your_refresh_secret

# OpenAI
OPENAI_API_KEY=your_openai_key

# Replicate
REPLICATE_API_TOKEN=your_replicate_token

# Cloudflare R2
R2_ACCOUNT_ID=your_account_id
R2_ACCESS_KEY_ID=your_access_key
R2_SECRET_ACCESS_KEY=your_secret_key
R2_BUCKET_NAME=your_bucket_name
R2_PUBLIC_URL=https://your-r2-public-url

# Fish Audio (voice narration)
FISH_AUDIO_API_KEY=your_fish_audio_key
AUDIO_KEY_SECRET=random_secret

# Resend
RESEND_API_KEY=your_resend_key
RESEND_FROM_EMAIL=noreply@yourdomain.com

# Google OAuth & Play
GOOGLE_CLIENT_ID=your_client_id
GOOGLE_SERVICE_ACCOUNT_KEY={"type":"service_account",...}
GOOGLE_PACKAGE_NAME=com.yourapp

# Apple IAP
APPLE_SHARED_SECRET=your_shared_secret

# Redis
REDIS_URL=redis://localhost:6379
```

### Run

```bash
# Development
npm run start:dev

# Production build
npm run build
npm run start:prod
```

---

## API Endpoints

### Auth
| Method | Endpoint | Description |
|---|---|---|
| POST | `/auth/register` | Register with email/password |
| POST | `/auth/login` | Login |
| POST | `/auth/refresh` | Refresh access token |
| POST | `/auth/logout` | Logout |
| POST | `/auth/oauth` | Google OAuth login |
| POST | `/auth/forgot-password` | Send reset code by email |
| POST | `/auth/verify-reset-code` | Verify reset code |
| POST | `/auth/reset-password` | Reset password |

### Stories
| Method | Endpoint | Description |
|---|---|---|
| POST | `/story` | Create a story (async generation) |
| GET | `/story/:id/status` | Poll generation status |
| GET | `/story/:id` | Get story with pages |
| DELETE | `/story/:id` | Delete story |
| POST | `/story/:id/share` | Share story publicly |
| GET | `/story/shared` | Public story feed |

### Characters
| Method | Endpoint | Description |
|---|---|---|
| POST | `/character` | Create a character |
| GET | `/character` | List user's characters |
| PATCH | `/character/:id` | Update a character |
| DELETE | `/character/:id` | Delete a character |

### Subscriptions
| Method | Endpoint | Description |
|---|---|---|
| POST | `/subscription/verify-purchase` | Verify IAP and activate subscription |
| GET | `/subscription` | Get user subscriptions |
| POST | `/subscription/cancel` | Cancel subscription |
| POST | `/subscription/google-webhook` | Google Play RTDN webhook (public) |

---

## Story Generation Flow

```
POST /story
    ↓
Validate user has StoryCoins
    ↓
Deduct 1 StoryCoin
    ↓
Return { storyId, status: "PENDING" } immediately
    ↓ (background)
Generate story text with GPT-4o-mini
    ↓
Generate page images in parallel (3 concurrent) with Flux Dev
    ↓
Upload images to Cloudflare R2
    ↓
Save pages to database
    ↓
status: "COMPLETED"  (or "FAILED" → StoryCoin refunded)
```

The client polls `GET /story/:id/status` until `COMPLETED`.

---

## Subscription Plans

| Plan | StoryCoins/month | Features |
|---|---|---|
| FREE | 0 | Basic access |
| EXPLORER | 0 | Extended access |
| ADVENTURER | +10 | Monthly coin credit |
| LEGEND | +20 | Monthly coin credit |

Coin credits are processed daily via cron. Google Play subscriptions are synced daily and via Pub/Sub RTDN webhooks.

---

## Deployment

Deployed on **Railway** with automatic builds on push.

```bash
# Build command
prisma generate && nest build

# Start command
nest start
```

The Prisma client is generated to `../generated/prisma` (custom output path).
