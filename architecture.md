# My AI Assistant — Architecture Overview

## Core Principles

1. **Complete Separation**: Standalone repository and infrastructure, completely isolated from other projects (including MyChat).
2. **Free-First**: Designed to run on free tiers (Supabase Free, Vite static hosting, Android local builds). No paid services or billing are enabled by default.
3. **Server-Only AI Keys**: The Gemini API key is stored exclusively in Supabase Edge Function secrets (`GEMINI_API_KEY`). Neither the Android app nor the Web app ever holds or transmits the Gemini API key.
4. **Clean Architecture**: Clear separation between `ui` (presentation), `domain` (models/use cases), and `data` / `services` (network/storage).

## High-Level Data Flow

```
[Android App (Compose + MVVM + Hilt)] ──┐
                                         ├──▶ [Supabase Auth & PostgreSQL]
[Web App (React + TS + Vite + PWA)]   ──┘         │
                                                  ▼
                                      [Supabase Edge Functions]
                                                  │ (server-side GEMINI_API_KEY)
                                                  ▼
                                           [Gemini API]
```

## Planned Layers

- **Android (`android/`)**: Kotlin, Jetpack Compose, Material 3, MVVM (`ViewModel` + `StateFlow`), Hilt DI, Gradle Version Catalog (`libs.versions.toml`).
- **Web (`web/`)**: React 18, TypeScript, Vite, responsive CSS layout, Progressive Web App (`vite-plugin-pwa`).
- **Backend (`supabase/`)**: PostgreSQL migrations (`migrations/`), Supabase Auth, and Deno-based Edge Functions (`functions/`).
