# Authentication Flow — Email OTP (Android & Web)

My AI Assistant uses **Supabase Authentication** with **Email One-Time Passcodes (OTP)** for passwordless sign-up and login across both Android and Web.

## Flow Overview

```text
[Login / Register Screen]
        │
        │  1. Request 6-digit Email OTP
        │     - Register: shouldCreateUser = true (+ optional display_name metadata)
        │     - Login:    shouldCreateUser = false
        ▼
[Supabase Auth sends 6-digit OTP email]
        │
        │  2. User enters 6-digit OTP on Verification Screen
        ▼
[verifyOtp(email, token, type = "email")]
        │
        │  3. Supabase issues JWT access token + refresh token
        │     - New users trigger handle_new_user() -> creates profiles + user_preferences
        ▼
[Persistent Authenticated Session]
        │
        ├─▶ Protected Home (Android) / Protected Dashboard (Web)
        └─▶ Logout -> clears local session and returns to Login
```

## Platform Implementation

### Web (`web/src/`)
- **Client**: `services/supabaseClient.ts` (`@supabase/supabase-js` with `persistSession: true`, `autoRefreshToken: true`).
- **Service**: `services/authService.ts` (`requestSignUpOtp`, `requestLoginOtp`, `verifyEmailOtp`, `signOut`).
- **State**: `context/AuthContext.tsx` subscribes to `supabase.auth.onAuthStateChange` and restores sessions on reload.
- **Screens**:
  - `pages/LoginPage.tsx`
  - `pages/RegisterPage.tsx`
  - `pages/OtpVerificationPage.tsx`
  - `pages/DashboardPage.tsx` (wrapped in `components/ProtectedRoute.tsx`)

### Android (`android/app/src/main/java/com/myaiassistant/app/`)
- **DI**: `di/SupabaseModule.kt` initializes `SupabaseClient` with `Auth` plugin using public `BuildConfig.SUPABASE_URL` and `BuildConfig.SUPABASE_ANON_KEY`.
- **Repository**: `data/repository/AuthRepository.kt` wraps `OTP` sign-in, `verifyEmailOtp`, `signOut`, and `sessionStatus` flow (persisted automatically by Supabase Kotlin SDK).
- **ViewModel**: `ui/auth/AuthViewModel.kt` (`@HiltViewModel`) exposes immutable `StateFlow<AuthUiState>`.
- **Screens & Navigation**:
  - `ui/auth/LoginScreen.kt`
  - `ui/auth/RegisterScreen.kt`
  - `ui/auth/OtpVerificationScreen.kt`
  - `ui/home/HomeScreen.kt` (protected)
  - `ui/navigation/AppNavHost.kt` (gates Home behind `AuthSessionState.Authenticated`)

## Security Checklist

- Clients use **only** `SUPABASE_URL` and the public `SUPABASE_ANON_KEY`.
- `SUPABASE_SERVICE_ROLE_KEY` is never bundled into Android or Web.
- Unauthenticated users cannot access protected screens or private PostgreSQL tables (blocked by both UI guards and PostgreSQL RLS).
