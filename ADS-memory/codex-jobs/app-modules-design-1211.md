# Codex job: design the reusable app modules package (design only, no code)

Owner request (2026-12-11): Jenzi should be able to create apps fast with standard building blocks already built in. Make them **one package with sub-packages**, not 10 new packages. The owner proposed the name `@jini-ai/expo-modules`, with subpaths such as `/uploads`, `/maps` and `/payments`. Each sub-package has a flexible interface, and providers plug in behind it: Stripe, Square, Apple and Google for payments; Apple Maps and Google Maps for maps; and so on.

## The 10 modules to design
1. Sign-in and accounts: email, Google and Apple sign-in, sessions, account deletion (an App Store requirement).
2. Notifications: Expo push, email and in-app messages behind one "notify this user" call, plus each user's preferences and quiet hours.
3. Payments: one-time purchases, subscriptions, refunds and receipts. Providers: Stripe, Square, Apple and Google in-app purchases.
4. Data and sync: data that works offline and syncs later.
5. File and photo uploads: resizing and cloud storage.
6. Email and SMS: password resets, receipts and verification codes.
7. Analytics and crash reports.
8. Admin and moderation: blocking users, handling reports and support tickets.
9. Settings and feature switches, per user and per app, with no new release needed.
10. Location and maps: Apple Maps and Google Maps.

## Reuse first (required)
Read `/Users/la/Programming/Jini/CAPABILITIES.md` and the packages it points to before designing anything. Jini already has `commerce`, `analytics`, `user-management`, `oauth`, `integrations`, `capability-providers`, `cms` (settings, outbox), `core/object-store` (a keyed provider registry, the pattern to copy) and `cookie-consent`. For each module, say what it reuses, what it wraps and what is genuinely new. Don't design a parallel version of something Jini already has.

Real precedent to read (read only): `/Users/la/Programming/All-GDate` uses Square payments and push notifications. **Never open these, and never quote any key:** `api-keys.ts`, `*.jks`, `.env*`, `android_playstore.json`, google-services files, `embeddings-key.json`, `keystoreForGooglePlay/`, `eas.json`, `logic/supabase/constants.supabase.config.ts`, `logic/__config.constants__/*`, `logic/payments/Payments.square.ts`, `state-management/zustand-stores/notifications/notificationStore.ts`. Tovu (`/Users/la/Programming/Tovu`) is a second real app to look at.

## Questions the design must answer, each with one recommendation
- **Name and scope.** "Expo modules" is already Expo's own term (the Expo Modules API / `expo-modules-core`), so `@jini-ai/expo-modules` may confuse people. Several modules also have a server half (payment webhooks, sending notifications, email) and serve React web apps too, not only Expo. Compare `@jini-ai/expo-modules` with a platform-neutral name such as `@jini-ai/app-modules`, and recommend one. Keep the owner's one-package-with-subpaths shape either way.
- **Shape of each subpath.** The split between the client (Expo, web) and the server. One interface per module, a provider registry, and how a provider declares what it can do (for example, Apple in-app purchase can't refund from the server).
- **Install flow in Jenzi.** The owner says "add payments" in chat. Jenzi then installs the module, asks which provider to use, stores the keys in that app's Secrets, and the AI builds against the interface. Which Jenzi plugin and guidance changes does this need?
- **Secrets and approval.** Payments and messaging must go through Jini's approval cards (`core/gated-mutations`). Keys live only in Secrets.
- **Testing.** A fake provider for each module so CI never spends money or sends messages. Which provider sandboxes to use for real checks.
- **Order of build.** Recommend the first two to build. The owner leans toward notifications and payments.

## Output
Write `ADS-memory/reports/plans/app-modules-design.md` in this Jenzi repo. Include:
- one section per module: its interface sketch in TypeScript types, its providers, what it reuses from Jini, its client and server parts, and its test fake
- the answers above
- a short list of open questions for the owner

Keep it readable and under about 1,500 lines. Design only: no package code and no changes outside that one file. Don't run tests, builds or installs. Do not commit, switch branches or touch git: real-AI tests are running from this checkout right now.
