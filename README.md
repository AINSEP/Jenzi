# Phone QA screenshots

Jenzi phone apps run in Expo Go on an iOS 26 simulator (macos-26 runner) and an Android emulator (ubuntu, KVM), driven by Maestro. Built by `development/phone-qa/`. Tested: main at 86b35a0. Run: https://github.com/AINSEP/Jenzi/actions/runs/51923135475

## Liquid Glass on iOS 26

| What | Screenshot |
|---|---|
| GlassView and GlassContainer over a colorful background (expo-glass-effect, through Jenzi) | <img src="ios/probe/shots/probe-glass.png" width="300" alt="probe-glass.png"> |
| The same glass, scrolled over the stripes | <img src="ios/probe/shots/probe-glass-scrolled.png" width="300" alt="probe-glass-scrolled.png"> |
| SwiftUI glass buttons (@expo/ui, buttonStyle glass / glassProminent, glassEffect) | _no screenshot_ |
| SwiftUI sheet (BottomSheet, medium detent) | _no screenshot_ |
| Glass in a plain Expo app (no Jenzi), for comparison | _no screenshot_ |
| expo-router native tabs (Liquid Glass tab bar), plain Expo only: Jenzi refuses expo-router | _no screenshot_ |

## Capabilities: does Jenzi block it, and does it work in Expo Go?

"Through Jenzi" = the probe app staged and served by Jenzi's own phone preview code. "Plain Expo" = the same screens in a normal Expo app, so a failure there is Expo Go's limit, not Jenzi's.

| Capability | Package | Jenzi blocks? (file:line, stated reason) | iOS 26 through Jenzi | iOS 26 plain Expo | Android through Jenzi | Android plain Expo | Screenshots (iOS / Android) |
|---|---|---|---|---|---|---|---|
| Native tabs (see the tab bar) | `expo-router/native-tabs` | no | not run | not run | not run | OK: this app runs on expo-router; the bar at the bottom is NativeTabs | _no screenshot_ <img src="android/probe-vanilla/shots/probe-native-tabs.png" width="120" alt="probe-native-tabs.png"> |
| Camera | `expo-camera` | no | not run | not run | not run | **no verdict read: Maestro saved no readable commands.json (maestro exit 1)** | _no screenshot_ _no screenshot_ |
| Apple / Google map | `expo-maps` | no | not run | not run | not run | OK: expo-maps GoogleMaps.View rendered | _no screenshot_ <img src="android/probe-vanilla/shots/probe-expo-maps.png" width="120" alt="probe-expo-maps.png"> |
| MapView | `react-native-maps` | no | not run | not run | not run | OK: react-native-maps MapView rendered | _no screenshot_ <img src="android/probe-vanilla/shots/probe-react-native-maps.png" width="120" alt="probe-react-native-maps.png"> |
| Skia canvas | `@shopify/react-native-skia` | no | not run | not run | not run | OK: Skia canvas rendered | _no screenshot_ <img src="android/probe-vanilla/shots/probe-skia.png" width="120" alt="probe-skia.png"> |
| Resize an image | `expo-image-manipulator` | no | not run | not run | not run | OK: resized to 100x75 | _no screenshot_ <img src="android/probe-vanilla/shots/probe-image-manipulator.png" width="120" alt="probe-image-manipulator.png"> |
| Liquid Glass views | `expo-glass-effect` | no | OK: Liquid Glass live (API true) | not run | **no verdict read: the flow stopped before it read the screen (maestro exit 1)** | **OK: Android: GlassView falls back to a plain view (then the flow stopped, maestro exit 1)** | <img src="ios/probe/shots/probe-glass.png" width="120" alt="probe-glass.png"> <img src="android/probe-vanilla/shots/probe-glass.png" width="120" alt="probe-glass.png"> |
| SwiftUI glass buttons and sheet | `@expo/ui/swift-ui` | no | **no verdict read: Maestro saved no readable commands.json (maestro exit 1)** | not run | not run | not run | _no screenshot_ _no screenshot_ |
| Blur | `expo-blur` | no | **no verdict read: the flow stopped before it read the screen (maestro exit 1)** | not run | **no verdict read: the flow stopped before it read the screen (maestro exit 1)** | OK: BlurView rendered | _no screenshot_ <img src="android/probe-vanilla/shots/probe-blur.png" width="120" alt="probe-blur.png"> |
| Mesh gradient | `expo-mesh-gradient` | no | OK: MeshGradientView rendered | not run | **no verdict read: the screen showed no OK or FAILED line in time (maestro exit 0)** | **no verdict read: the screen showed no OK or FAILED line in time (maestro exit 0)** | <img src="ios/probe/shots/probe-mesh-gradient.png" width="120" alt="probe-mesh-gradient.png"> <img src="android/probe/shots/probe-mesh-gradient.png" width="120" alt="probe-mesh-gradient.png"> |
| SF Symbols | `expo-symbols` | no | **no verdict read: the screen showed no OK or FAILED line in time (maestro exit 0)** | not run | OK: SymbolView rendered | OK: SymbolView rendered | <img src="ios/probe/shots/probe-symbols.png" width="120" alt="probe-symbols.png"> <img src="android/probe/shots/probe-symbols.png" width="120" alt="probe-symbols.png"> |
| Remote image | `expo-image` | no | OK: remote image 800x500 | not run | OK: remote image 384x240 | OK: remote image 384x240 | <img src="ios/probe/shots/probe-image.png" width="120" alt="probe-image.png"> <img src="android/probe/shots/probe-image.png" width="120" alt="probe-image.png"> |
| Audio play and pause | `expo-audio + expo-file-system` | no | OK: play advanced to 0.49s, pause stopped it | not run | OK: play advanced to 1.11s, pause stopped it | OK: play advanced to 1.10s, pause stopped it | <img src="ios/probe/shots/probe-audio.png" width="120" alt="probe-audio.png"> <img src="android/probe/shots/probe-audio.png" width="120" alt="probe-audio.png"> |
| Haptics | `expo-haptics` | no | OK: impact + notification haptics sent | not run | OK: impact + notification haptics sent | OK: impact + notification haptics sent | <img src="ios/probe/shots/probe-haptics.png" width="120" alt="probe-haptics.png"> <img src="android/probe/shots/probe-haptics.png" width="120" alt="probe-haptics.png"> |
| Local notification | `expo-notifications` | no | **no verdict read: Maestro saved no readable commands.json (maestro exit 1)** | not run | OK: permission undetermined; local notification scheduled (37febc88) | OK: permission undetermined; local notification scheduled (d3e22e37) | _no screenshot_ <img src="android/probe/shots/probe-notifications.png" width="120" alt="probe-notifications.png"> |
| Location permission | `expo-location` | no | **no verdict read: Maestro saved no readable commands.json (maestro exit 1)** | not run | OK: foreground permission undetermined; services on | OK: foreground permission undetermined; services on | _no screenshot_ <img src="android/probe/shots/probe-location.png" width="120" alt="probe-location.png"> |
| SQLite, secure store, files | `expo-sqlite + expo-secure-store + expo-file-system` | no | not run | not run | OK: sqlite ok; secure ok; file ok | OK: sqlite ok; secure ok; file ok | _no screenshot_ <img src="android/probe/shots/probe-storage.png" width="120" alt="probe-storage.png"> |
| Device, battery, clipboard, crypto, sensors | `expo-device + others` | no | not run | not run | OK: device sdk_gphone64_x86_64; battery 1.00; clipboard probe; sha256 ba9c736f; biometric hw true; accelerometer true | OK: device sdk_gphone64_x86_64; battery 1.00; clipboard probe; sha256 ba9c736f; biometric hw true; accelerometer true | _no screenshot_ <img src="android/probe/shots/probe-device.png" width="120" alt="probe-device.png"> |
| SVG | `react-native-svg` | no | not run | not run | OK: react-native-svg rendered | OK: react-native-svg rendered | _no screenshot_ <img src="android/probe/shots/probe-svg.png" width="120" alt="probe-svg.png"> |
| Reanimated worklet | `react-native-reanimated` | no | not run | not run | OK: worklet animation running | OK: worklet animation running | _no screenshot_ <img src="android/probe/shots/probe-reanimated.png" width="120" alt="probe-reanimated.png"> |
| 500-row list | `@shopify/flash-list` | no | not run | not run | OK: FlashList with 500 rows | OK: FlashList with 500 rows | _no screenshot_ <img src="android/probe/shots/probe-flash-list.png" width="120" alt="probe-flash-list.png"> |
| WebView | `react-native-webview` | no | not run | not run | OK: WebView rendered inline HTML | OK: WebView rendered inline HTML | _no screenshot_ <img src="android/probe/shots/probe-webview.png" width="120" alt="probe-webview.png"> |
| Jetpack Compose (Android) | `@expo/ui/jetpack-compose` | no | not run | not run | OK: Jetpack Compose Host rendered | OK: Jetpack Compose Host rendered | _no screenshot_ <img src="android/probe/shots/probe-compose.png" width="120" alt="probe-compose.png"> |
| Load every staged module | `bundledNativeModules.json` | n/a | not run | not run | **no verdict read: the screen showed no OK or FAILED line in time (maestro exit 0)** | OK: all 43 modules loaded | _no screenshot_ <img src="android/probe/shots/probe-all-modules.png" width="120" alt="probe-all-modules.png"> |

What a real Jenzi phone preview says when an app imports a refused package:

| Import | Preview state | Error |
|---|---|---|
| `expo-camera` | ready | Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. |
| `expo-maps` | ready | Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. |
| `react-native-maps` | ready | Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. |
| `@shopify/react-native-skia` | ready | Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. |
| `expo-image-manipulator` | ready | Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. |
| `expo-router` | ready | Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. |
| `expo-glass-effect` | ready | Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. Warning: Unable to resolve manifest assets. Icons and fonts might not work. This operation was aborted. |

Scaffold limits (what the user's files cannot change):

- `mobile/index.js` is written by Jenzi: `import { registerRootComponent } from 'expo'; import App from './src/App';  registerRootComponent(App);`
- Editable paths: `mobile/src/assets/logo.png` **no**, `mobile/src/assets/tone.wav` **no**, `mobile/src/assets/font.ttf` **no**, `mobile/assets/icon.png` **no**, `mobile/app.json` yes, `mobile/index.js` yes, `mobile/app/_layout.tsx` yes

## iOS 26 simulator

### fieldnotes

Served: yes. Took 1569s.
- flow 01-open: pass
- flow 02-filters: **fail** (exit 1)
- flow 03-add-task: **fail** (exit 1)
- flow 04-complete-task: **fail** (exit 1)
- flow 05-appearance: pass
- crawler: time ran out before 21 of 24 controls
- crawler: tapped 3 controls; 3 changed nothing: "Fieldnotes", "Shared board", "Small steps."; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="ios/fieldnotes/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="ios/fieldnotes/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="ios/fieldnotes/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="ios/fieldnotes/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-Fieldnotes | crawl-02-Shared-board | crawl-03-Small-steps | crawl-99-scrolled |
|---|---|---|---|
| <img src="ios/fieldnotes/shots/crawl-01-Fieldnotes.png" width="200" alt="crawl-01-Fieldnotes.png"> | <img src="ios/fieldnotes/shots/crawl-02-Shared-board.png" width="200" alt="crawl-02-Shared-board.png"> | <img src="ios/fieldnotes/shots/crawl-03-Small-steps.png" width="200" alt="crawl-03-Small-steps.png"> | <img src="ios/fieldnotes/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> |

| fieldnotes-01-open | fieldnotes-02-board-loaded | fieldnotes-03-filter-todo | fieldnotes-05-typing |
|---|---|---|---|
| <img src="ios/fieldnotes/shots/fieldnotes-01-open.png" width="200" alt="fieldnotes-01-open.png"> | <img src="ios/fieldnotes/shots/fieldnotes-02-board-loaded.png" width="200" alt="fieldnotes-02-board-loaded.png"> | <img src="ios/fieldnotes/shots/fieldnotes-03-filter-todo.png" width="200" alt="fieldnotes-03-filter-todo.png"> | <img src="ios/fieldnotes/shots/fieldnotes-05-typing.png" width="200" alt="fieldnotes-05-typing.png"> |

| fieldnotes-08-theme-light | fieldnotes-09-theme-bold | fieldnotes-10-theme-pastel | fieldnotes-11-theme-dark |
|---|---|---|---|
| <img src="ios/fieldnotes/shots/fieldnotes-08-theme-light.png" width="200" alt="fieldnotes-08-theme-light.png"> | <img src="ios/fieldnotes/shots/fieldnotes-09-theme-bold.png" width="200" alt="fieldnotes-09-theme-bold.png"> | <img src="ios/fieldnotes/shots/fieldnotes-10-theme-pastel.png" width="200" alt="fieldnotes-10-theme-pastel.png"> | <img src="ios/fieldnotes/shots/fieldnotes-11-theme-dark.png" width="200" alt="fieldnotes-11-theme-dark.png"> |

| step-003-tapOnElement-Open | step-004-assertCondition-2_of_.+_complete | step-004-tapOnElement-Continue | step-005-tapOnElement-Got_it |
|---|---|---|---|
| <img src="ios/fieldnotes/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="ios/fieldnotes/shots/step-004-assertCondition-2_of_.+_complete.png" width="200" alt="step-004-assertCondition-2_of_.+_complete.png"> | <img src="ios/fieldnotes/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> | <img src="ios/fieldnotes/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> |

| step-005-tapOnElement-Open | step-006-assertCondition-Share_kickoff_notes | step-006-hideKeyboard | step-006-tapOnElement-Continue |
|---|---|---|---|
| <img src="ios/fieldnotes/shots/step-005-tapOnElement-Open.png" width="200" alt="step-005-tapOnElement-Open.png"> | <img src="ios/fieldnotes/shots/step-006-assertCondition-Share_kickoff_notes.png" width="200" alt="step-006-assertCondition-Share_kickoff_notes.png"> | <img src="ios/fieldnotes/shots/step-006-hideKeyboard.png" width="200" alt="step-006-hideKeyboard.png"> | <img src="ios/fieldnotes/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> |

| step-007-tapOnElement-Got_it |
|---|
| <img src="ios/fieldnotes/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> |

### probe

Served: yes. Took 2763s.

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="ios/probe/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="ios/probe/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="ios/probe/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="ios/probe/shots/99-final.png" width="200" alt="99-final.png"> |

| probe-audio | probe-glass-scrolled | probe-glass | probe-haptics |
|---|---|---|---|
| <img src="ios/probe/shots/probe-audio.png" width="200" alt="probe-audio.png"> | <img src="ios/probe/shots/probe-glass-scrolled.png" width="200" alt="probe-glass-scrolled.png"> | <img src="ios/probe/shots/probe-glass.png" width="200" alt="probe-glass.png"> | <img src="ios/probe/shots/probe-haptics.png" width="200" alt="probe-haptics.png"> |

| probe-image | probe-mesh-gradient | probe-symbols | step-003-tapOnElement-Continue |
|---|---|---|---|
| <img src="ios/probe/shots/probe-image.png" width="200" alt="probe-image.png"> | <img src="ios/probe/shots/probe-mesh-gradient.png" width="200" alt="probe-mesh-gradient.png"> | <img src="ios/probe/shots/probe-symbols.png" width="200" alt="probe-symbols.png"> | <img src="ios/probe/shots/step-003-tapOnElement-Continue.png" width="200" alt="step-003-tapOnElement-Continue.png"> |

| step-003-tapOnElement-Open | step-003-tapOnElement-probe-back | step-004-assertCondition-probe-list | step-004-tapOnElement-Continue |
|---|---|---|---|
| <img src="ios/probe/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="ios/probe/shots/step-003-tapOnElement-probe-back.png" width="200" alt="step-003-tapOnElement-probe-back.png"> | <img src="ios/probe/shots/step-004-assertCondition-probe-list.png" width="200" alt="step-004-assertCondition-probe-list.png"> | <img src="ios/probe/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> |

| step-005-assertCondition-(OKFAILED) | step-005-tapOnElement-Got_it | step-007-copyTextFrom-(OKFAILED) |
|---|---|---|
| <img src="ios/probe/shots/step-005-assertCondition-(OKFAILED).png" width="200" alt="step-005-assertCondition-(OKFAILED).png"> | <img src="ios/probe/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> | <img src="ios/probe/shots/step-007-copyTextFrom-(OKFAILED).png" width="200" alt="step-007-copyTextFrom-(OKFAILED).png"> |

### probe-vanilla

Served: yes. Took 361s.

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="ios/probe-vanilla/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="ios/probe-vanilla/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="ios/probe-vanilla/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="ios/probe-vanilla/shots/99-final.png" width="200" alt="99-final.png"> |

| step-003-tapOnElement-Open | step-004-tapOnElement-Continue | step-005-tapOnElement-Got_it |
|---|---|---|
| <img src="ios/probe-vanilla/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="ios/probe-vanilla/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> | <img src="ios/probe-vanilla/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> |

### starter

Served: yes. Took 1260s.
- flow 01-open: pass
- flow 02-switch: **fail** (exit 1)
- crawler: tapped 2 controls; 2 changed nothing: "Quiet mode", "Sounds on"; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="ios/starter/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="ios/starter/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="ios/starter/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="ios/starter/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-Quiet-mode | crawl-02-Sounds-on | crawl-99-scrolled | starter-01-open |
|---|---|---|---|
| <img src="ios/starter/shots/crawl-01-Quiet-mode.png" width="200" alt="crawl-01-Quiet-mode.png"> | <img src="ios/starter/shots/crawl-02-Sounds-on.png" width="200" alt="crawl-02-Sounds-on.png"> | <img src="ios/starter/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> | <img src="ios/starter/shots/starter-01-open.png" width="200" alt="starter-01-open.png"> |

| starter-02-quiet-on | step-003-tapOnElement-Open | step-004-tapOnElement-Continue | step-005-tapOnElement-Got_it |
|---|---|---|---|
| <img src="ios/starter/shots/starter-02-quiet-on.png" width="200" alt="starter-02-quiet-on.png"> | <img src="ios/starter/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="ios/starter/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> | <img src="ios/starter/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> |

| step-005-tapOnElement-Open | step-006-assertCondition-Sounds_off | step-006-tapOnElement-Continue | step-007-tapOnElement-Got_it |
|---|---|---|---|
| <img src="ios/starter/shots/step-005-tapOnElement-Open.png" width="200" alt="step-005-tapOnElement-Open.png"> | <img src="ios/starter/shots/step-006-assertCondition-Sounds_off.png" width="200" alt="step-006-assertCondition-Sounds_off.png"> | <img src="ios/starter/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> | <img src="ios/starter/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> |

### stillwave

Served: yes. Took 1060s.
- crawler: time ran out before 11 of 15 controls
- crawler: tapped 4 controls; 0 changed nothing; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="ios/stillwave/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="ios/stillwave/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="ios/stillwave/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="ios/stillwave/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-Open-library | crawl-02-Now-Playing | crawl-03-Sleep-timer | crawl-04-Lunar-Tide |
|---|---|---|---|
| <img src="ios/stillwave/shots/crawl-01-Open-library.png" width="200" alt="crawl-01-Open-library.png"> | <img src="ios/stillwave/shots/crawl-02-Now-Playing.png" width="200" alt="crawl-02-Now-Playing.png"> | <img src="ios/stillwave/shots/crawl-03-Sleep-timer.png" width="200" alt="crawl-03-Sleep-timer.png"> | <img src="ios/stillwave/shots/crawl-04-Lunar-Tide.png" width="200" alt="crawl-04-Lunar-Tide.png"> |

| crawl-99-scrolled | step-003-tapOnElement-Open | step-004-tapOnElement-Continue | step-005-tapOnElement-Got_it |
|---|---|---|---|
| <img src="ios/stillwave/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> | <img src="ios/stillwave/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="ios/stillwave/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> | <img src="ios/stillwave/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> |

## Android emulator

### fieldnotes

Served: yes. Took 325s.
- flow 01-open: pass
- flow 02-filters: pass
- flow 03-add-task: pass
- flow 04-complete-task: pass
- flow 05-appearance: pass
- crawler: tapped 4 controls; 1 changed nothing: "Forgot email?"; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/fieldnotes/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/fieldnotes/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/fieldnotes/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/fieldnotes/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-Learn-more-about-using-your-ac | crawl-02-Forgot-email | crawl-03-Next | crawl-04-Create-account |
|---|---|---|---|
| <img src="android/fieldnotes/shots/crawl-01-Learn-more-about-using-your-ac.png" width="200" alt="crawl-01-Learn-more-about-using-your-ac.png"> | <img src="android/fieldnotes/shots/crawl-02-Forgot-email.png" width="200" alt="crawl-02-Forgot-email.png"> | <img src="android/fieldnotes/shots/crawl-03-Next.png" width="200" alt="crawl-03-Next.png"> | <img src="android/fieldnotes/shots/crawl-04-Create-account.png" width="200" alt="crawl-04-Create-account.png"> |

| crawl-99-scrolled | fieldnotes-01-open | fieldnotes-02-board-loaded | fieldnotes-03-filter-todo |
|---|---|---|---|
| <img src="android/fieldnotes/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> | <img src="android/fieldnotes/shots/fieldnotes-01-open.png" width="200" alt="fieldnotes-01-open.png"> | <img src="android/fieldnotes/shots/fieldnotes-02-board-loaded.png" width="200" alt="fieldnotes-02-board-loaded.png"> | <img src="android/fieldnotes/shots/fieldnotes-03-filter-todo.png" width="200" alt="fieldnotes-03-filter-todo.png"> |

| fieldnotes-04-filter-done | fieldnotes-05-typing | fieldnotes-06-task-added | fieldnotes-07-task-ticked |
|---|---|---|---|
| <img src="android/fieldnotes/shots/fieldnotes-04-filter-done.png" width="200" alt="fieldnotes-04-filter-done.png"> | <img src="android/fieldnotes/shots/fieldnotes-05-typing.png" width="200" alt="fieldnotes-05-typing.png"> | <img src="android/fieldnotes/shots/fieldnotes-06-task-added.png" width="200" alt="fieldnotes-06-task-added.png"> | <img src="android/fieldnotes/shots/fieldnotes-07-task-ticked.png" width="200" alt="fieldnotes-07-task-ticked.png"> |

| fieldnotes-08-theme-light | fieldnotes-09-theme-bold | fieldnotes-10-theme-pastel | fieldnotes-11-theme-dark |
|---|---|---|---|
| <img src="android/fieldnotes/shots/fieldnotes-08-theme-light.png" width="200" alt="fieldnotes-08-theme-light.png"> | <img src="android/fieldnotes/shots/fieldnotes-09-theme-bold.png" width="200" alt="fieldnotes-09-theme-bold.png"> | <img src="android/fieldnotes/shots/fieldnotes-10-theme-pastel.png" width="200" alt="fieldnotes-10-theme-pastel.png"> | <img src="android/fieldnotes/shots/fieldnotes-11-theme-dark.png" width="200" alt="fieldnotes-11-theme-dark.png"> |

| step-003-tapOnElement-Open | step-004-tapOnElement-Continue | step-005-tapOnElement-Got_it | step-005-tapOnElement-Open |
|---|---|---|---|
| <img src="android/fieldnotes/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="android/fieldnotes/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> | <img src="android/fieldnotes/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> | <img src="android/fieldnotes/shots/step-005-tapOnElement-Open.png" width="200" alt="step-005-tapOnElement-Open.png"> |

| step-006-tapOnElement-Continue | step-007-tapOnElement-Got_it |
|---|---|
| <img src="android/fieldnotes/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> | <img src="android/fieldnotes/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> |

### probe

Served: yes. Took 922s.

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/probe/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/probe/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/probe/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/probe/shots/99-final.png" width="200" alt="99-final.png"> |

| probe-all-modules | probe-audio | probe-compose | probe-device |
|---|---|---|---|
| <img src="android/probe/shots/probe-all-modules.png" width="200" alt="probe-all-modules.png"> | <img src="android/probe/shots/probe-audio.png" width="200" alt="probe-audio.png"> | <img src="android/probe/shots/probe-compose.png" width="200" alt="probe-compose.png"> | <img src="android/probe/shots/probe-device.png" width="200" alt="probe-device.png"> |

| probe-flash-list-scrolled | probe-flash-list | probe-haptics | probe-image |
|---|---|---|---|
| <img src="android/probe/shots/probe-flash-list-scrolled.png" width="200" alt="probe-flash-list-scrolled.png"> | <img src="android/probe/shots/probe-flash-list.png" width="200" alt="probe-flash-list.png"> | <img src="android/probe/shots/probe-haptics.png" width="200" alt="probe-haptics.png"> | <img src="android/probe/shots/probe-image.png" width="200" alt="probe-image.png"> |

| probe-location | probe-mesh-gradient | probe-notifications | probe-reanimated |
|---|---|---|---|
| <img src="android/probe/shots/probe-location.png" width="200" alt="probe-location.png"> | <img src="android/probe/shots/probe-mesh-gradient.png" width="200" alt="probe-mesh-gradient.png"> | <img src="android/probe/shots/probe-notifications.png" width="200" alt="probe-notifications.png"> | <img src="android/probe/shots/probe-reanimated.png" width="200" alt="probe-reanimated.png"> |

| probe-storage | probe-svg | probe-symbols | probe-webview |
|---|---|---|---|
| <img src="android/probe/shots/probe-storage.png" width="200" alt="probe-storage.png"> | <img src="android/probe/shots/probe-svg.png" width="200" alt="probe-svg.png"> | <img src="android/probe/shots/probe-symbols.png" width="200" alt="probe-symbols.png"> | <img src="android/probe/shots/probe-webview.png" width="200" alt="probe-webview.png"> |

| step-003-scrollUntilVisible-open-blur | step-003-scrollUntilVisible-open-glass | step-003-tapOnElement-Continue | step-003-tapOnElement-Open |
|---|---|---|---|
| <img src="android/probe/shots/step-003-scrollUntilVisible-open-blur.png" width="200" alt="step-003-scrollUntilVisible-open-blur.png"> | <img src="android/probe/shots/step-003-scrollUntilVisible-open-glass.png" width="200" alt="step-003-scrollUntilVisible-open-glass.png"> | <img src="android/probe/shots/step-003-tapOnElement-Continue.png" width="200" alt="step-003-tapOnElement-Continue.png"> | <img src="android/probe/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> |

| step-003-tapOnElement-probe-back | step-004-assertCondition-probe-list | step-004-tapOnElement-Continue | step-005-assertCondition-(OKFAILED) |
|---|---|---|---|
| <img src="android/probe/shots/step-003-tapOnElement-probe-back.png" width="200" alt="step-003-tapOnElement-probe-back.png"> | <img src="android/probe/shots/step-004-assertCondition-probe-list.png" width="200" alt="step-004-assertCondition-probe-list.png"> | <img src="android/probe/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> | <img src="android/probe/shots/step-005-assertCondition-(OKFAILED).png" width="200" alt="step-005-assertCondition-(OKFAILED).png"> |

| step-005-tapOnElement-Got_it | step-007-copyTextFrom-(OKFAILED) |
|---|---|
| <img src="android/probe/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> | <img src="android/probe/shots/step-007-copyTextFrom-(OKFAILED).png" width="200" alt="step-007-copyTextFrom-(OKFAILED).png"> |

### probe-vanilla

Served: yes. Took 931s.
- flow native-tabs: pass

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/probe-vanilla/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/probe-vanilla/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/probe-vanilla/shots/99-final.png" width="200" alt="99-final.png"> |

| probe-all-modules | probe-audio | probe-blur | probe-compose |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-all-modules.png" width="200" alt="probe-all-modules.png"> | <img src="android/probe-vanilla/shots/probe-audio.png" width="200" alt="probe-audio.png"> | <img src="android/probe-vanilla/shots/probe-blur.png" width="200" alt="probe-blur.png"> | <img src="android/probe-vanilla/shots/probe-compose.png" width="200" alt="probe-compose.png"> |

| probe-device | probe-expo-maps | probe-flash-list-scrolled | probe-flash-list |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-device.png" width="200" alt="probe-device.png"> | <img src="android/probe-vanilla/shots/probe-expo-maps.png" width="200" alt="probe-expo-maps.png"> | <img src="android/probe-vanilla/shots/probe-flash-list-scrolled.png" width="200" alt="probe-flash-list-scrolled.png"> | <img src="android/probe-vanilla/shots/probe-flash-list.png" width="200" alt="probe-flash-list.png"> |

| probe-glass | probe-haptics | probe-image-manipulator | probe-image |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-glass.png" width="200" alt="probe-glass.png"> | <img src="android/probe-vanilla/shots/probe-haptics.png" width="200" alt="probe-haptics.png"> | <img src="android/probe-vanilla/shots/probe-image-manipulator.png" width="200" alt="probe-image-manipulator.png"> | <img src="android/probe-vanilla/shots/probe-image.png" width="200" alt="probe-image.png"> |

| probe-location | probe-mesh-gradient | probe-native-tabs | probe-notifications |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-location.png" width="200" alt="probe-location.png"> | <img src="android/probe-vanilla/shots/probe-mesh-gradient.png" width="200" alt="probe-mesh-gradient.png"> | <img src="android/probe-vanilla/shots/probe-native-tabs.png" width="200" alt="probe-native-tabs.png"> | <img src="android/probe-vanilla/shots/probe-notifications.png" width="200" alt="probe-notifications.png"> |

| probe-react-native-maps | probe-reanimated | probe-skia | probe-storage |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-react-native-maps.png" width="200" alt="probe-react-native-maps.png"> | <img src="android/probe-vanilla/shots/probe-reanimated.png" width="200" alt="probe-reanimated.png"> | <img src="android/probe-vanilla/shots/probe-skia.png" width="200" alt="probe-skia.png"> | <img src="android/probe-vanilla/shots/probe-storage.png" width="200" alt="probe-storage.png"> |

| probe-svg | probe-symbols | probe-webview | step-003-tapOnElement-Continue |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-svg.png" width="200" alt="probe-svg.png"> | <img src="android/probe-vanilla/shots/probe-symbols.png" width="200" alt="probe-symbols.png"> | <img src="android/probe-vanilla/shots/probe-webview.png" width="200" alt="probe-webview.png"> | <img src="android/probe-vanilla/shots/step-003-tapOnElement-Continue.png" width="200" alt="step-003-tapOnElement-Continue.png"> |

| step-003-tapOnElement-Open | step-003-tapOnElement-probe-back | step-004-assertCondition-probe-list | step-004-tapOnElement-Continue |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="android/probe-vanilla/shots/step-003-tapOnElement-probe-back.png" width="200" alt="step-003-tapOnElement-probe-back.png"> | <img src="android/probe-vanilla/shots/step-004-assertCondition-probe-list.png" width="200" alt="step-004-assertCondition-probe-list.png"> | <img src="android/probe-vanilla/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> |

| step-005-assertCondition-(OKFAILED) | step-005-tapOnElement-Got_it | step-007-copyTextFrom-(OKFAILED) | vanilla-native-tabs-glass |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/step-005-assertCondition-(OKFAILED).png" width="200" alt="step-005-assertCondition-(OKFAILED).png"> | <img src="android/probe-vanilla/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> | <img src="android/probe-vanilla/shots/step-007-copyTextFrom-(OKFAILED).png" width="200" alt="step-007-copyTextFrom-(OKFAILED).png"> | <img src="android/probe-vanilla/shots/vanilla-native-tabs-glass.png" width="200" alt="vanilla-native-tabs-glass.png"> |

### starter

Served: yes. Took 339s.
- flow 01-open: pass
- flow 02-switch: pass
- crawler: tapped 10 controls; 8 changed nothing: "Phone", "Messages", "Predicted app: Gmail", "Chrome", "Camera", "Google search", "Google app", "Voice search"; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/starter/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/starter/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/starter/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/starter/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-Sat-Dec-26 | crawl-02-Phone | crawl-03-Messages | crawl-04-Predicted-app-Gmail |
|---|---|---|---|
| <img src="android/starter/shots/crawl-01-Sat-Dec-26.png" width="200" alt="crawl-01-Sat-Dec-26.png"> | <img src="android/starter/shots/crawl-02-Phone.png" width="200" alt="crawl-02-Phone.png"> | <img src="android/starter/shots/crawl-03-Messages.png" width="200" alt="crawl-03-Messages.png"> | <img src="android/starter/shots/crawl-04-Predicted-app-Gmail.png" width="200" alt="crawl-04-Predicted-app-Gmail.png"> |

| crawl-05-Chrome | crawl-06-Camera | crawl-07-Google-search | crawl-08-Google-app |
|---|---|---|---|
| <img src="android/starter/shots/crawl-05-Chrome.png" width="200" alt="crawl-05-Chrome.png"> | <img src="android/starter/shots/crawl-06-Camera.png" width="200" alt="crawl-06-Camera.png"> | <img src="android/starter/shots/crawl-07-Google-search.png" width="200" alt="crawl-07-Google-search.png"> | <img src="android/starter/shots/crawl-08-Google-app.png" width="200" alt="crawl-08-Google-app.png"> |

| crawl-09-Voice-search | crawl-10-Google-Lens | crawl-99-scrolled | starter-01-open |
|---|---|---|---|
| <img src="android/starter/shots/crawl-09-Voice-search.png" width="200" alt="crawl-09-Voice-search.png"> | <img src="android/starter/shots/crawl-10-Google-Lens.png" width="200" alt="crawl-10-Google-Lens.png"> | <img src="android/starter/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> | <img src="android/starter/shots/starter-01-open.png" width="200" alt="starter-01-open.png"> |

| starter-02-quiet-on | starter-03-quiet-off | step-003-tapOnElement-Open | step-004-tapOnElement-Continue |
|---|---|---|---|
| <img src="android/starter/shots/starter-02-quiet-on.png" width="200" alt="starter-02-quiet-on.png"> | <img src="android/starter/shots/starter-03-quiet-off.png" width="200" alt="starter-03-quiet-off.png"> | <img src="android/starter/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="android/starter/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> |

| step-005-tapOnElement-Got_it | step-005-tapOnElement-Open | step-006-tapOnElement-Continue | step-007-tapOnElement-Got_it |
|---|---|---|---|
| <img src="android/starter/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> | <img src="android/starter/shots/step-005-tapOnElement-Open.png" width="200" alt="step-005-tapOnElement-Open.png"> | <img src="android/starter/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> | <img src="android/starter/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> |

### stillwave

Served: yes. Took 181s.
- crawler: Maestro could not read the view hierarchy, so no controls were tapped. estroDriverApp(AndroidDriver.kt:1295) at maestro.drivers.AndroidDriver.close(AndroidDriver.kt:182) at maestro.Maestro.close(Maestro.kt:606) at maestro.cli.session.MaestroSessionManager$MaestroSession.close(MaestroSessionManager.kt:471) at maestro.cli.session.MaestroSessionManager.newSession$lambda$2(MaestroSessionManager.kt:129) at kotlin.concurrent.ThreadsKt$thread$thread$1.run(Thread.kt:30)
- crawler: tapped 0 controls; 0 changed nothing; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/stillwave/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/stillwave/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/stillwave/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/stillwave/shots/99-final.png" width="200" alt="99-final.png"> |

| step-003-tapOnElement-Open | step-004-tapOnElement-Continue | step-005-tapOnElement-Got_it |
|---|---|---|
| <img src="android/stillwave/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="android/stillwave/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> | <img src="android/stillwave/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> |

## Caching

The emulator and the simulator are not rebuilt from scratch each run. actions/cache keeps the Android system image and a booted AVD snapshot, Maestro, Expo Go downloads, and Jenzi's staged Expo SDK (keyed on the files that decide what is staged). The iOS simulator ships with the macos-26 runner image, so it only needs a boot.
