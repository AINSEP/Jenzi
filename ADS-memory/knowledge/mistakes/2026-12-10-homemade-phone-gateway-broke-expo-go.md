# A home-made security gateway in front of Metro broke Expo Go, one address at a time

- date: 2026-12-10
- agent: claude-code primary (Coordinator)
- caught_by: user correction

## What I was told to do
Let the owner open a Jenzi-made Expo app on their Android phone by scanning a QR code with Expo Go.

## What I actually did
Kept the phone preview's custom gateway (features/preview/src/server/expo-phone-lan.ts), which only forwards paths under a secret `/phone/<hex>/` prefix. Then I patched it one failure at a time: the bundle URL without the prefix, the link without its trailing slash, `/status`. Each fix was checked only with curl from the Mac. The owner scanned about five QR codes over 30+ minutes. Real Expo Go also asks for `/hot`, `/message` and `/inspector/*` without the prefix, so more breakage was coming.

## Why it went wrong
React Native dev support builds its dev-server URLs from the bare host:port, but the gateway required a path prefix. That design conflict was never checked against a real Expo Go request trace. My verification replayed the landing URL with curl, so it could not show what the real client asks for. I added a request log only after the third failure.

## Possible guards (ideas only — not implemented)
- Before wrapping a standard dev tool in custom auth or proxies, check how the tool normally runs, and ask the owner before departing from it.
- Device features are not "verified" until a real client's request trace has been checked, not only a curl emulation.
- Keep a recorded real Expo Go request sequence as a test fixture.
