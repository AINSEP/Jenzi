# Phone QA screenshots

Jenzi phone apps run in Expo Go on an iOS 26 simulator (macos-26 runner) and an Android emulator (ubuntu, KVM), driven by Maestro. Built by `development/phone-qa/` on branch jenzi/real-ai-evals-1211. Run: https://github.com/AINSEP/Jenzi/actions/runs/50255578208

## Liquid Glass on iOS 26

| What | Screenshot |
|---|---|
| GlassView and GlassContainer over a colorful background (expo-glass-effect, through Jenzi) | _no screenshot_ |
| The same glass, scrolled over the stripes | _no screenshot_ |
| SwiftUI glass buttons (@expo/ui, buttonStyle glass / glassProminent, glassEffect) | _no screenshot_ |
| SwiftUI sheet (BottomSheet, medium detent) | _no screenshot_ |
| Glass in a plain Expo app (no Jenzi), for comparison | _no screenshot_ |
| expo-router native tabs (Liquid Glass tab bar), plain Expo only: Jenzi refuses expo-router | _no screenshot_ |

## Capabilities: does Jenzi block it, and does it work in Expo Go?

"Through Jenzi" = the probe app staged and served by Jenzi's own phone preview code. "Plain Expo" = the same screens in a normal Expo app, so a failure there is Expo Go's limit, not Jenzi's.

| Capability | Package | Jenzi blocks? (file:line, stated reason) | iOS 26 through Jenzi | iOS 26 plain Expo | Android through Jenzi | Android plain Expo | Screenshots (iOS / Android) |
|---|---|---|---|---|---|---|---|
| Native tabs (see the tab bar) | `expo-router/native-tabs` | no | not run | opened, no verdict read | not run | **screen did not open** (maestro 1) | _no screenshot_ _no screenshot_ |
| Camera | `expo-camera` | no | not run | opened, no verdict read | not run | **screen did not open** (maestro 1) | _no screenshot_ _no screenshot_ |
| Apple / Google map | `expo-maps` | no | not run | opened, no verdict read | not run | **screen did not open** (maestro 1) | _no screenshot_ _no screenshot_ |
| MapView | `react-native-maps` | no | not run | opened, no verdict read | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-react-native-maps.png" width="120" alt="probe-react-native-maps.png"> |
| Skia canvas | `@shopify/react-native-skia` | no | not run | opened, no verdict read | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-skia.png" width="120" alt="probe-skia.png"> |
| Resize an image | `expo-image-manipulator` | no | not run | opened, no verdict read | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-image-manipulator.png" width="120" alt="probe-image-manipulator.png"> |
| Liquid Glass views | `expo-glass-effect` | no | not run | opened, no verdict read | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-glass.png" width="120" alt="probe-glass.png"> |
| SwiftUI glass buttons and sheet | `@expo/ui/swift-ui` | no | not run | opened, no verdict read | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-swiftui-glass.png" width="120" alt="probe-swiftui-glass.png"> |
| Blur | `expo-blur` | no | not run | opened, no verdict read | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-blur.png" width="120" alt="probe-blur.png"> |
| Mesh gradient | `expo-mesh-gradient` | no | not run | opened, no verdict read | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-mesh-gradient.png" width="120" alt="probe-mesh-gradient.png"> |
| SF Symbols | `expo-symbols` | no | not run | opened, no verdict read | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-symbols.png" width="120" alt="probe-symbols.png"> |
| Remote image | `expo-image` | no | not run | not run | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-image.png" width="120" alt="probe-image.png"> |
| Audio play and pause | `expo-audio + expo-file-system` | no | not run | not run | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-audio.png" width="120" alt="probe-audio.png"> |
| Haptics | `expo-haptics` | no | not run | not run | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-haptics.png" width="120" alt="probe-haptics.png"> |
| Local notification | `expo-notifications` | no | not run | not run | not run | **screen did not open** (maestro 1) | _no screenshot_ _no screenshot_ |
| Location permission | `expo-location` | no | not run | not run | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-location.png" width="120" alt="probe-location.png"> |
| SQLite, secure store, files | `expo-sqlite + expo-secure-store + expo-file-system` | no | not run | not run | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-storage.png" width="120" alt="probe-storage.png"> |
| Device, battery, clipboard, crypto, sensors | `expo-device + others` | no | not run | not run | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-device.png" width="120" alt="probe-device.png"> |
| SVG | `react-native-svg` | no | not run | not run | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-svg.png" width="120" alt="probe-svg.png"> |
| Reanimated worklet | `react-native-reanimated` | no | not run | not run | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-reanimated.png" width="120" alt="probe-reanimated.png"> |
| 500-row list | `@shopify/flash-list` | no | not run | not run | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-flash-list.png" width="120" alt="probe-flash-list.png"> |
| WebView | `react-native-webview` | no | not run | not run | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-webview.png" width="120" alt="probe-webview.png"> |
| Jetpack Compose (Android) | `@expo/ui/jetpack-compose` | no | not run | not run | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-compose.png" width="120" alt="probe-compose.png"> |
| Load every staged module | `bundledNativeModules.json` | n/a | not run | not run | not run | opened, no verdict read | _no screenshot_ <img src="android/probe-vanilla/shots/probe-all-modules.png" width="120" alt="probe-all-modules.png"> |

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

### probe

Served: **no** (error: The Android bundle did not compile: Unable to resolve module fs from /Users/runner/work/Jenzi/Jenzi/qa-data/expo/sdk-58.1.1/node_modules/expo-build-properties/build/android.js: fs could not be found within the project or in these directories:). Took 217s.

### probe-vanilla

Served: yes. Took 2867s.

| 00-open-prompt | 01-opened | 02-ready |
|---|---|---|
| <img src="ios/probe-vanilla/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="ios/probe-vanilla/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="ios/probe-vanilla/shots/02-ready.png" width="200" alt="02-ready.png"> |

### starter

No result (the job stopped before this app finished).

### stillwave

Served: yes. Took 3169s.
- crawler: tapped 15 controls; 1 changed nothing: "Stillwave"; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="ios/stillwave/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="ios/stillwave/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="ios/stillwave/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="ios/stillwave/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-Open-library | crawl-02-Now-Playing | crawl-03-Sleep-timer | crawl-04-Lunar-Tide |
|---|---|---|---|
| <img src="ios/stillwave/shots/crawl-01-Open-library.png" width="200" alt="crawl-01-Open-library.png"> | <img src="ios/stillwave/shots/crawl-02-Now-Playing.png" width="200" alt="crawl-02-Now-Playing.png"> | <img src="ios/stillwave/shots/crawl-03-Sleep-timer.png" width="200" alt="crawl-03-Sleep-timer.png"> | <img src="ios/stillwave/shots/crawl-04-Lunar-Tide.png" width="200" alt="crawl-04-Lunar-Tide.png"> |

| crawl-05-Stillwave | crawl-06-Add-to-favorites | crawl-07-Seek | crawl-08-Shuffle |
|---|---|---|---|
| <img src="ios/stillwave/shots/crawl-05-Stillwave.png" width="200" alt="crawl-05-Stillwave.png"> | <img src="ios/stillwave/shots/crawl-06-Add-to-favorites.png" width="200" alt="crawl-06-Add-to-favorites.png"> | <img src="ios/stillwave/shots/crawl-07-Seek.png" width="200" alt="crawl-07-Seek.png"> | <img src="ios/stillwave/shots/crawl-08-Shuffle.png" width="200" alt="crawl-08-Shuffle.png"> |

| crawl-09-Previous | crawl-10-Play | crawl-11-Next | crawl-12-Repeat-off |
|---|---|---|---|
| <img src="ios/stillwave/shots/crawl-09-Previous.png" width="200" alt="crawl-09-Previous.png"> | <img src="ios/stillwave/shots/crawl-10-Play.png" width="200" alt="crawl-10-Play.png"> | <img src="ios/stillwave/shots/crawl-11-Next.png" width="200" alt="crawl-11-Next.png"> | <img src="ios/stillwave/shots/crawl-12-Repeat-off.png" width="200" alt="crawl-12-Repeat-off.png"> |

| crawl-13-Up-next | crawl-14-End-of-queue | crawl-15-Open-queue | crawl-99-scrolled |
|---|---|---|---|
| <img src="ios/stillwave/shots/crawl-13-Up-next.png" width="200" alt="crawl-13-Up-next.png"> | <img src="ios/stillwave/shots/crawl-14-End-of-queue.png" width="200" alt="crawl-14-End-of-queue.png"> | <img src="ios/stillwave/shots/crawl-15-Open-queue.png" width="200" alt="crawl-15-Open-queue.png"> | <img src="ios/stillwave/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> |

| step-003-tapOnElement-Open | step-004-tapOnElement-Continue | step-005-tapOnElement-Got_it |
|---|---|---|
| <img src="ios/stillwave/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="ios/stillwave/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> | <img src="ios/stillwave/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> |

## Android emulator

### fieldnotes

Served: yes. Took 406s.
- flow 01-open: pass
- flow 02-filters: pass
- flow 03-add-task: **fail** (exit 1)
- flow 04-complete-task: pass
- flow 05-appearance: **fail** (exit 1)
- crawler: tapped 7 controls; 3 changed nothing: "Forgot email?", "For my child", "For work or my business"; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/fieldnotes/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/fieldnotes/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/fieldnotes/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/fieldnotes/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-Learn-more-about-using-your-ac | crawl-02-Forgot-email | crawl-03-Next | crawl-04-Create-account |
|---|---|---|---|
| <img src="android/fieldnotes/shots/crawl-01-Learn-more-about-using-your-ac.png" width="200" alt="crawl-01-Learn-more-about-using-your-ac.png"> | <img src="android/fieldnotes/shots/crawl-02-Forgot-email.png" width="200" alt="crawl-02-Forgot-email.png"> | <img src="android/fieldnotes/shots/crawl-03-Next.png" width="200" alt="crawl-03-Next.png"> | <img src="android/fieldnotes/shots/crawl-04-Create-account.png" width="200" alt="crawl-04-Create-account.png"> |

| crawl-05-For-my-personal-use | crawl-06-For-my-child | crawl-07-For-work-or-my-business | crawl-99-scrolled |
|---|---|---|---|
| <img src="android/fieldnotes/shots/crawl-05-For-my-personal-use.png" width="200" alt="crawl-05-For-my-personal-use.png"> | <img src="android/fieldnotes/shots/crawl-06-For-my-child.png" width="200" alt="crawl-06-For-my-child.png"> | <img src="android/fieldnotes/shots/crawl-07-For-work-or-my-business.png" width="200" alt="crawl-07-For-work-or-my-business.png"> | <img src="android/fieldnotes/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> |

| fieldnotes-01-open | fieldnotes-02-board-loaded | fieldnotes-03-filter-todo | fieldnotes-04-filter-done |
|---|---|---|---|
| <img src="android/fieldnotes/shots/fieldnotes-01-open.png" width="200" alt="fieldnotes-01-open.png"> | <img src="android/fieldnotes/shots/fieldnotes-02-board-loaded.png" width="200" alt="fieldnotes-02-board-loaded.png"> | <img src="android/fieldnotes/shots/fieldnotes-03-filter-todo.png" width="200" alt="fieldnotes-03-filter-todo.png"> | <img src="android/fieldnotes/shots/fieldnotes-04-filter-done.png" width="200" alt="fieldnotes-04-filter-done.png"> |

| fieldnotes-05-typing | fieldnotes-07-task-ticked | step-003-scrollUntilVisible-Pastel | step-003-tapOnElement-Open |
|---|---|---|---|
| <img src="android/fieldnotes/shots/fieldnotes-05-typing.png" width="200" alt="fieldnotes-05-typing.png"> | <img src="android/fieldnotes/shots/fieldnotes-07-task-ticked.png" width="200" alt="fieldnotes-07-task-ticked.png"> | <img src="android/fieldnotes/shots/step-003-scrollUntilVisible-Pastel.png" width="200" alt="step-003-scrollUntilVisible-Pastel.png"> | <img src="android/fieldnotes/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> |

| step-004-tapOnElement-Continue | step-005-tapOnElement-Got_it | step-005-tapOnElement-Open | step-006-tapOnElement-Continue |
|---|---|---|---|
| <img src="android/fieldnotes/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> | <img src="android/fieldnotes/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> | <img src="android/fieldnotes/shots/step-005-tapOnElement-Open.png" width="200" alt="step-005-tapOnElement-Open.png"> | <img src="android/fieldnotes/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> |

| step-007-tapOnElement-Add_task | step-007-tapOnElement-Got_it |
|---|---|
| <img src="android/fieldnotes/shots/step-007-tapOnElement-Add_task.png" width="200" alt="step-007-tapOnElement-Add_task.png"> | <img src="android/fieldnotes/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> |

### probe

Served: **no** (error: The Android bundle did not compile: Unable to resolve module fs from /home/runner/work/Jenzi/Jenzi/qa-data/expo/sdk-58.1.1/node_modules/expo-build-properties/build/pluginConfig.js: fs could not be found within the project or in these directories:). Took 13s.

### probe-vanilla

Served: yes. Took 1332s.
- flow native-tabs: pass

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/probe-vanilla/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/probe-vanilla/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/probe-vanilla/shots/99-final.png" width="200" alt="99-final.png"> |

| probe-all-modules | probe-audio | probe-blur | probe-compose |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-all-modules.png" width="200" alt="probe-all-modules.png"> | <img src="android/probe-vanilla/shots/probe-audio.png" width="200" alt="probe-audio.png"> | <img src="android/probe-vanilla/shots/probe-blur.png" width="200" alt="probe-blur.png"> | <img src="android/probe-vanilla/shots/probe-compose.png" width="200" alt="probe-compose.png"> |

| probe-device | probe-flash-list-scrolled | probe-flash-list | probe-glass-scrolled |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-device.png" width="200" alt="probe-device.png"> | <img src="android/probe-vanilla/shots/probe-flash-list-scrolled.png" width="200" alt="probe-flash-list-scrolled.png"> | <img src="android/probe-vanilla/shots/probe-flash-list.png" width="200" alt="probe-flash-list.png"> | <img src="android/probe-vanilla/shots/probe-glass-scrolled.png" width="200" alt="probe-glass-scrolled.png"> |

| probe-glass | probe-haptics | probe-image-manipulator | probe-image |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-glass.png" width="200" alt="probe-glass.png"> | <img src="android/probe-vanilla/shots/probe-haptics.png" width="200" alt="probe-haptics.png"> | <img src="android/probe-vanilla/shots/probe-image-manipulator.png" width="200" alt="probe-image-manipulator.png"> | <img src="android/probe-vanilla/shots/probe-image.png" width="200" alt="probe-image.png"> |

| probe-location | probe-mesh-gradient | probe-react-native-maps | probe-reanimated |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-location.png" width="200" alt="probe-location.png"> | <img src="android/probe-vanilla/shots/probe-mesh-gradient.png" width="200" alt="probe-mesh-gradient.png"> | <img src="android/probe-vanilla/shots/probe-react-native-maps.png" width="200" alt="probe-react-native-maps.png"> | <img src="android/probe-vanilla/shots/probe-reanimated.png" width="200" alt="probe-reanimated.png"> |

| probe-skia | probe-storage | probe-svg | probe-swiftui-glass |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-skia.png" width="200" alt="probe-skia.png"> | <img src="android/probe-vanilla/shots/probe-storage.png" width="200" alt="probe-storage.png"> | <img src="android/probe-vanilla/shots/probe-svg.png" width="200" alt="probe-svg.png"> | <img src="android/probe-vanilla/shots/probe-swiftui-glass.png" width="200" alt="probe-swiftui-glass.png"> |

| probe-symbols | probe-webview | step-003-scrollUntilVisible-open-camera | step-003-scrollUntilVisible-open-expo-maps |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-symbols.png" width="200" alt="probe-symbols.png"> | <img src="android/probe-vanilla/shots/probe-webview.png" width="200" alt="probe-webview.png"> | <img src="android/probe-vanilla/shots/step-003-scrollUntilVisible-open-camera.png" width="200" alt="step-003-scrollUntilVisible-open-camera.png"> | <img src="android/probe-vanilla/shots/step-003-scrollUntilVisible-open-expo-maps.png" width="200" alt="step-003-scrollUntilVisible-open-expo-maps.png"> |

| step-003-scrollUntilVisible-open-native-tabs | step-003-tapOnElement-Continue | step-003-tapOnElement-Open | step-003-tapOnElement-probe-back |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/step-003-scrollUntilVisible-open-native-tabs.png" width="200" alt="step-003-scrollUntilVisible-open-native-tabs.png"> | <img src="android/probe-vanilla/shots/step-003-tapOnElement-Continue.png" width="200" alt="step-003-tapOnElement-Continue.png"> | <img src="android/probe-vanilla/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="android/probe-vanilla/shots/step-003-tapOnElement-probe-back.png" width="200" alt="step-003-tapOnElement-probe-back.png"> |

| step-004-assertCondition-probe-list | step-004-tapOnElement-Continue | step-005-assertCondition-(OKFAILED) | step-005-tapOnElement-Got_it |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/step-004-assertCondition-probe-list.png" width="200" alt="step-004-assertCondition-probe-list.png"> | <img src="android/probe-vanilla/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> | <img src="android/probe-vanilla/shots/step-005-assertCondition-(OKFAILED).png" width="200" alt="step-005-assertCondition-(OKFAILED).png"> | <img src="android/probe-vanilla/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> |

| step-007-copyTextFrom-(OKFAILED) | vanilla-native-tabs-glass |
|---|---|
| <img src="android/probe-vanilla/shots/step-007-copyTextFrom-(OKFAILED).png" width="200" alt="step-007-copyTextFrom-(OKFAILED).png"> | <img src="android/probe-vanilla/shots/vanilla-native-tabs-glass.png" width="200" alt="vanilla-native-tabs-glass.png"> |

### starter

Served: yes. Took 257s.
- flow 01-open: pass
- flow 02-switch: pass
- crawler: tapped 4 controls; 1 changed nothing: "Forgot email?"; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/starter/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/starter/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/starter/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/starter/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-Learn-more-about-using-your-ac | crawl-02-Forgot-email | crawl-03-Next | crawl-04-Create-account |
|---|---|---|---|
| <img src="android/starter/shots/crawl-01-Learn-more-about-using-your-ac.png" width="200" alt="crawl-01-Learn-more-about-using-your-ac.png"> | <img src="android/starter/shots/crawl-02-Forgot-email.png" width="200" alt="crawl-02-Forgot-email.png"> | <img src="android/starter/shots/crawl-03-Next.png" width="200" alt="crawl-03-Next.png"> | <img src="android/starter/shots/crawl-04-Create-account.png" width="200" alt="crawl-04-Create-account.png"> |

| crawl-99-scrolled | starter-01-open | starter-02-quiet-on | starter-03-quiet-off |
|---|---|---|---|
| <img src="android/starter/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> | <img src="android/starter/shots/starter-01-open.png" width="200" alt="starter-01-open.png"> | <img src="android/starter/shots/starter-02-quiet-on.png" width="200" alt="starter-02-quiet-on.png"> | <img src="android/starter/shots/starter-03-quiet-off.png" width="200" alt="starter-03-quiet-off.png"> |

| step-003-tapOnElement-Open | step-004-tapOnElement-Continue | step-005-tapOnElement-Got_it | step-005-tapOnElement-Open |
|---|---|---|---|
| <img src="android/starter/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="android/starter/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> | <img src="android/starter/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> | <img src="android/starter/shots/step-005-tapOnElement-Open.png" width="200" alt="step-005-tapOnElement-Open.png"> |

| step-006-tapOnElement-Continue | step-007-tapOnElement-Got_it |
|---|---|
| <img src="android/starter/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> | <img src="android/starter/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> |

### stillwave

Served: yes. Took 360s.
- crawler: tapped 10 controls; 8 changed nothing: "Phone", "Messages", "Predicted app: Gmail", "Chrome", "Camera", "Google search", "Google app", "Voice search"; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/stillwave/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/stillwave/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/stillwave/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/stillwave/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-Fri-Dec-18 | crawl-02-Phone | crawl-03-Messages | crawl-04-Predicted-app-Gmail |
|---|---|---|---|
| <img src="android/stillwave/shots/crawl-01-Fri-Dec-18.png" width="200" alt="crawl-01-Fri-Dec-18.png"> | <img src="android/stillwave/shots/crawl-02-Phone.png" width="200" alt="crawl-02-Phone.png"> | <img src="android/stillwave/shots/crawl-03-Messages.png" width="200" alt="crawl-03-Messages.png"> | <img src="android/stillwave/shots/crawl-04-Predicted-app-Gmail.png" width="200" alt="crawl-04-Predicted-app-Gmail.png"> |

| crawl-05-Chrome | crawl-06-Camera | crawl-07-Google-search | crawl-08-Google-app |
|---|---|---|---|
| <img src="android/stillwave/shots/crawl-05-Chrome.png" width="200" alt="crawl-05-Chrome.png"> | <img src="android/stillwave/shots/crawl-06-Camera.png" width="200" alt="crawl-06-Camera.png"> | <img src="android/stillwave/shots/crawl-07-Google-search.png" width="200" alt="crawl-07-Google-search.png"> | <img src="android/stillwave/shots/crawl-08-Google-app.png" width="200" alt="crawl-08-Google-app.png"> |

| crawl-09-Voice-search | crawl-10-Google-Lens | crawl-99-scrolled | step-003-tapOnElement-Open |
|---|---|---|---|
| <img src="android/stillwave/shots/crawl-09-Voice-search.png" width="200" alt="crawl-09-Voice-search.png"> | <img src="android/stillwave/shots/crawl-10-Google-Lens.png" width="200" alt="crawl-10-Google-Lens.png"> | <img src="android/stillwave/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> | <img src="android/stillwave/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> |

| step-004-tapOnElement-Continue | step-005-tapOnElement-Got_it |
|---|---|
| <img src="android/stillwave/shots/step-004-tapOnElement-Continue.png" width="200" alt="step-004-tapOnElement-Continue.png"> | <img src="android/stillwave/shots/step-005-tapOnElement-Got_it.png" width="200" alt="step-005-tapOnElement-Got_it.png"> |

## Caching

The emulator and the simulator are not rebuilt from scratch each run. actions/cache keeps the Android system image and a booted AVD snapshot, Maestro, Expo Go downloads, and Jenzi's staged Expo SDK (keyed on the files that decide what is staged). The iOS simulator ships with the macos-26 runner image, so it only needs a boot.
