# Database Schema & Row Level Security

All application tables live in the `public` schema of Supabase PostgreSQL and tie user ownership directly to `auth.users(id)` with `ON DELETE CASCADE`.

## Tables

### 1. `public.profiles`

| Column | Type | Constraints |
| --- | --- | --- |
| `id` | `uuid` | `PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE` |
| `display_name` | `text` | Nullable |
| `avatar_url` | `text` | Nullable |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` (auto-updated by trigger) |

### 2. `public.conversations`

| Column | Type | Constraints |
| --- | --- | --- |
| `id` | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `user_id` | `uuid` | `NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE` |
| `title` | `text` | `NOT NULL DEFAULT 'New Conversation'` |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` (auto-updated by trigger) |

### 3. `public.messages`

| Column | Type | Constraints |
| --- | --- | --- |
| `id` | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `conversation_id` | `uuid` | `NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE` |
| `user_id` | `uuid` | `NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE` |
| `role` | `text` | `NOT NULL CHECK (role IN ('user', 'assistant', 'system'))` |
| `content` | `text` | `NOT NULL` |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` |

### 4. `public.memories`

| Column | Type | Constraints |
| --- | --- | --- |
| `id` | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `user_id` | `uuid` | `NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE` |
| `memory_content` | `text` | `NOT NULL` |
| `category` | `text` | `NOT NULL DEFAULT 'general'` |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` (auto-updated by trigger) |

### 5. `public.user_preferences`

| Column | Type | Constraints |
| --- | --- | --- |
| `user_id` | `uuid` | `PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE` |
| `preferred_language` | `text` | `NOT NULL DEFAULT 'en'` |
| `theme` | `text` | `NOT NULL DEFAULT 'system' CHECK (theme IN ('light', 'dark', 'system'))` |
| `voice_enabled` | `boolean` | `NOT NULL DEFAULT false` |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` (auto-updated by trigger) |

## Indexes

- `idx_conversations_user_id_updated_at` on `conversations (user_id, updated_at DESC)`
- `idx_messages_conversation_id_created_at` on `messages (conversation_id, created_at ASC)`
- `idx_messages_user_id` on `messages (user_id)`
- `idx_memories_user_id_category` on `memories (user_id, category)`
- `idx_memories_user_id_updated_at` on `memories (user_id, updated_at DESC)`

## Triggers

- `set_updated_at()`: Maintains `updated_at = now()` on `UPDATE` for `profiles`, `conversations`, `memories`, and `user_preferences`.
- `handle_new_user()` (`SECURITY DEFINER`, `SET search_path = public`): Automatically inserts default `profiles` and `user_preferences` rows when a new user is created in `auth.users`.

## Row Level Security (RLS) Matrix

All 5 tables revoke all privileges from `PUBLIC` and `anon`, and enable + force RLS for `authenticated`:

| Table | Operations | Policy Rule (`authenticated`) |
| --- | --- | --- |
| `profiles` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | `(SELECT auth.uid()) = id` |
| `conversations` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | `(SELECT auth.uid()) = user_id` |
| `messages` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | `(SELECT auth.uid()) = user_id` **AND** parent `conversations.user_id = (SELECT auth.uid())` |
| `memories` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | `(SELECT auth.uid()) = user_id` |
| `user_preferences` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | `(SELECT auth.uid()) = user_id` |
