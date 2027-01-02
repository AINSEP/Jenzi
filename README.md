# Phone QA screenshots

Jenzi phone apps run in Expo Go on an iOS 26 simulator (macos-26 runner) and an Android emulator (ubuntu, KVM), driven by Maestro. Built by `development/phone-qa/`. Tested: main at 5744e3e. Run: https://github.com/AINSEP/Jenzi/actions/runs/53276694327

## Liquid Glass on iOS 26

| What | Screenshot |
|---|---|
| GlassView and GlassContainer over a colorful background (expo-glass-effect, through Jenzi) | <img src="ios/probe/shots/probe-glass.png" width="300" alt="probe-glass.png"> |
| The same glass, scrolled over the stripes | <img src="ios/probe/shots/probe-glass-scrolled.png" width="300" alt="probe-glass-scrolled.png"> |
| SwiftUI glass buttons (@expo/ui, buttonStyle glass / glassProminent, glassEffect) | <img src="ios/probe/shots/probe-swiftui-glass.png" width="300" alt="probe-swiftui-glass.png"> |
| SwiftUI sheet (BottomSheet, medium detent) | <img src="ios/probe/shots/probe-swiftui-glass-sheet.png" width="300" alt="probe-swiftui-glass-sheet.png"> |
| Glass in a plain Expo app (no Jenzi), for comparison | <img src="ios/probe-vanilla/shots/probe-glass.png" width="300" alt="probe-glass.png"> |
| expo-router native tabs (Liquid Glass tab bar), plain Expo only: Jenzi refuses expo-router | <img src="ios/probe-vanilla/shots/vanilla-native-tabs-glass.png" width="300" alt="vanilla-native-tabs-glass.png"> |

## Capabilities: does Jenzi block it, and does it work in Expo Go?

"Through Jenzi" = the probe app staged and served by Jenzi's own phone preview code. "Plain Expo" = the same screens in a normal Expo app, so a failure there is Expo Go's limit, not Jenzi's.

| Capability | Package | Jenzi blocks? (file:line, stated reason) | iOS 26 through Jenzi | iOS 26 plain Expo | Android through Jenzi | Android plain Expo | Screenshots (iOS / Android) |
|---|---|---|---|---|---|---|---|
| Native tabs (see the tab bar) | `expo-router/native-tabs` | no | not run | OK: this app runs on expo-router; the bar at the bottom is NativeTabs | not run | OK: this app runs on expo-router; the bar at the bottom is NativeTabs | <img src="ios/probe-vanilla/shots/probe-native-tabs.png" width="120" alt="probe-native-tabs.png"> <img src="android/probe-vanilla/shots/probe-native-tabs.png" width="120" alt="probe-native-tabs.png"> |
| Camera | `expo-camera` | no | not run | OK: camera permission undetermined; available undefined | not run | OK: camera permission undetermined; available undefined | <img src="ios/probe-vanilla/shots/probe-camera.png" width="120" alt="probe-camera.png"> <img src="android/probe-vanilla/shots/probe-camera.png" width="120" alt="probe-camera.png"> |
| Apple / Google map | `expo-maps` | no | not run | OK: expo-maps AppleMaps.View rendered | not run | OK: expo-maps GoogleMaps.View rendered | <img src="ios/probe-vanilla/shots/probe-expo-maps.png" width="120" alt="probe-expo-maps.png"> <img src="android/probe-vanilla/shots/probe-expo-maps.png" width="120" alt="probe-expo-maps.png"> |
| MapView | `react-native-maps` | no | not run | OK: react-native-maps MapView rendered | not run | OK: react-native-maps MapView rendered | <img src="ios/probe-vanilla/shots/probe-react-native-maps.png" width="120" alt="probe-react-native-maps.png"> <img src="android/probe-vanilla/shots/probe-react-native-maps.png" width="120" alt="probe-react-native-maps.png"> |
| Skia canvas | `@shopify/react-native-skia` | no | not run | OK: Skia canvas rendered | not run | OK: Skia canvas rendered (a tap did nothing and was pressed again: open) | <img src="ios/probe-vanilla/shots/probe-skia.png" width="120" alt="probe-skia.png"> <img src="android/probe-vanilla/shots/probe-skia.png" width="120" alt="probe-skia.png"> |
| Resize an image | `expo-image-manipulator` | no | not run | OK: resized to 100x75 | not run | OK: resized to 100x75 | <img src="ios/probe-vanilla/shots/probe-image-manipulator.png" width="120" alt="probe-image-manipulator.png"> <img src="android/probe-vanilla/shots/probe-image-manipulator.png" width="120" alt="probe-image-manipulator.png"> |
| Liquid Glass views | `expo-glass-effect` | no | OK: Liquid Glass live (API true) (a tap did nothing and was pressed again: open) | OK: Liquid Glass live (API true) | OK: Android: GlassView falls back to a plain view | OK: Android: GlassView falls back to a plain view | <img src="ios/probe/shots/probe-glass.png" width="120" alt="probe-glass.png"> <img src="android/probe/shots/probe-glass.png" width="120" alt="probe-glass.png"> |
| SwiftUI glass buttons and sheet | `@expo/ui/swift-ui` | no | OK: SwiftUI Host rendered (a tap did nothing and was pressed again: close) | OK: SwiftUI Host rendered (a tap did nothing and was pressed again: open) | not run | not run | <img src="ios/probe/shots/probe-swiftui-glass.png" width="120" alt="probe-swiftui-glass.png"> _no screenshot_ |
| Blur | `expo-blur` | no | OK: BlurView rendered | OK: BlurView rendered (a tap did nothing and was pressed again: open) | OK: BlurView rendered | OK: BlurView rendered | <img src="ios/probe/shots/probe-blur.png" width="120" alt="probe-blur.png"> <img src="android/probe/shots/probe-blur.png" width="120" alt="probe-blur.png"> |
| Mesh gradient | `expo-mesh-gradient` | no | OK: MeshGradientView rendered (a tap did nothing and was pressed again: open) | OK: MeshGradientView rendered | not run | not run | <img src="ios/probe/shots/probe-mesh-gradient.png" width="120" alt="probe-mesh-gradient.png"> _no screenshot_ |
| SF Symbols | `expo-symbols` | no | OK: SymbolView rendered | OK: SymbolView rendered | OK: SymbolView rendered | OK: SymbolView rendered | <img src="ios/probe/shots/probe-symbols.png" width="120" alt="probe-symbols.png"> <img src="android/probe/shots/probe-symbols.png" width="120" alt="probe-symbols.png"> |
| Remote image | `expo-image` | no | OK: remote image 800x500 | OK: remote image 800x500 | OK: remote image 384x240 | OK: remote image 384x240 | <img src="ios/probe/shots/probe-image.png" width="120" alt="probe-image.png"> <img src="android/probe/shots/probe-image.png" width="120" alt="probe-image.png"> |
| Audio play and pause | `expo-audio + expo-file-system` | no | **FAILED: play() did not advance: currentTime=0.169856584** | OK: play advanced to 0.55s, pause stopped it | OK: play advanced to 1.09s, pause stopped it | OK: play advanced to 1.10s, pause stopped it | <img src="ios/probe/shots/probe-audio.png" width="120" alt="probe-audio.png"> <img src="android/probe/shots/probe-audio.png" width="120" alt="probe-audio.png"> |
| Haptics | `expo-haptics` | no | OK: impact + notification haptics sent | OK: impact + notification haptics sent | OK: impact + notification haptics sent | OK: impact + notification haptics sent | <img src="ios/probe/shots/probe-haptics.png" width="120" alt="probe-haptics.png"> <img src="android/probe/shots/probe-haptics.png" width="120" alt="probe-haptics.png"> |
| Local notification | `expo-notifications` | no | OK: permission undetermined; local notification scheduled (f5883b25) | OK: permission undetermined; local notification scheduled (53a57a1f) | OK: permission undetermined; local notification scheduled (301d27e0) | OK: permission undetermined; local notification scheduled (6ed41999) | <img src="ios/probe/shots/probe-notifications.png" width="120" alt="probe-notifications.png"> <img src="android/probe/shots/probe-notifications.png" width="120" alt="probe-notifications.png"> |
| Location permission | `expo-location` | no | OK: foreground permission undetermined; services on | OK: foreground permission undetermined; services on | OK: foreground permission undetermined; services on | OK: foreground permission undetermined; services on | <img src="ios/probe/shots/probe-location.png" width="120" alt="probe-location.png"> <img src="android/probe/shots/probe-location.png" width="120" alt="probe-location.png"> |
| SQLite, secure store, files | `expo-sqlite + expo-secure-store + expo-file-system` | no | OK: sqlite ok; secure ok; file ok | OK: sqlite ok; secure ok; file ok | OK: sqlite ok; secure ok; file ok | OK: sqlite ok; secure ok; file ok | <img src="ios/probe/shots/probe-storage.png" width="120" alt="probe-storage.png"> <img src="android/probe/shots/probe-storage.png" width="120" alt="probe-storage.png"> |
| Device, battery, clipboard, crypto, sensors | `expo-device + others` | no | OK: device Simulator iOS; battery -1.00; clipboard probe; sha256 ba9c736f; biometric hw true; accelerometer false | OK: device Simulator iOS; battery -1.00; clipboard probe; sha256 ba9c736f; biometric hw true; accelerometer false | OK: device sdk_gphone64_x86_64; battery 1.00; clipboard probe; sha256 ba9c736f; biometric hw true; accelerometer true | OK: device sdk_gphone64_x86_64; battery 1.00; clipboard probe; sha256 ba9c736f; biometric hw true; accelerometer true | <img src="ios/probe/shots/probe-device.png" width="120" alt="probe-device.png"> <img src="android/probe/shots/probe-device.png" width="120" alt="probe-device.png"> |
| SVG | `react-native-svg` | no | OK: react-native-svg rendered | OK: react-native-svg rendered | OK: react-native-svg rendered | OK: react-native-svg rendered | <img src="ios/probe/shots/probe-svg.png" width="120" alt="probe-svg.png"> <img src="android/probe/shots/probe-svg.png" width="120" alt="probe-svg.png"> |
| Reanimated worklet | `react-native-reanimated` | no | OK: worklet animation running | OK: worklet animation running | OK: worklet animation running (a tap did nothing and was pressed again: open) | OK: worklet animation running | <img src="ios/probe/shots/probe-reanimated.png" width="120" alt="probe-reanimated.png"> <img src="android/probe/shots/probe-reanimated.png" width="120" alt="probe-reanimated.png"> |
| 500-row list | `@shopify/flash-list` | no | **no verdict read: scrolling to open-flash-list failed (maestro exit 1)** | OK: FlashList with 500 rows | OK: FlashList with 500 rows | OK: FlashList with 500 rows | <img src="ios/probe-vanilla/shots/probe-flash-list.png" width="120" alt="probe-flash-list.png"> <img src="android/probe/shots/probe-flash-list.png" width="120" alt="probe-flash-list.png"> |
| WebView | `react-native-webview` | no | OK: WebView rendered inline HTML | **no verdict read: scrolling to open-webview failed (maestro exit 1)** | OK: WebView rendered inline HTML | OK: WebView rendered inline HTML | <img src="ios/probe/shots/probe-webview.png" width="120" alt="probe-webview.png"> <img src="android/probe/shots/probe-webview.png" width="120" alt="probe-webview.png"> |
| Jetpack Compose (Android) | `@expo/ui/jetpack-compose` | no | not run | not run | OK: Jetpack Compose Host rendered | OK: Jetpack Compose Host rendered | _no screenshot_ <img src="android/probe/shots/probe-compose.png" width="120" alt="probe-compose.png"> |
| Load every staged module | `bundledNativeModules.json` | n/a | **FAILED: 2 of 114 modules threw on load (expo-brownfield, expo-widgets). expo-brownfield: Cannot find native module 'ExpoBrownfieldModule' / expo-widgets: Cannot find native module 'ExpoWidgets' (a tap did nothing and was pressed again: open)** | **no verdict read: scrolling to open-all-modules failed (maestro exit 1)** | OK: all 112 modules loaded (a tap did nothing and was pressed again: open) | OK: all 43 modules loaded | <img src="ios/probe/shots/probe-all-modules.png" width="120" alt="probe-all-modules.png"> <img src="android/probe/shots/probe-all-modules.png" width="120" alt="probe-all-modules.png"> |

- ios/probe — Expo Go unavailable: expo-app-metrics (ExpoAppMetrics)
- ios/probe — Expo Go unavailable: expo-observe (ExpoObserve)
- android/probe — Expo Go unavailable: expo-app-metrics (ExpoAppMetrics)
- android/probe — Expo Go unavailable: expo-observe (ExpoObserve)
- android/probe — Expo Go unavailable: expo-brownfield (ExpoBrownfieldModule)
- android/probe — Expo Go unavailable: expo-widgets (ExpoWidgets)
- android/probe — Expo Go lacks the ExpoMeshGradient native view for the mesh-gradient screen.
- android/probe-vanilla — Expo Go lacks the ExpoMeshGradient native view for the mesh-gradient screen.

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

Served: yes. Took 1714s.
- flow 01-open: pass
- flow 02-filters: pass
- flow 03-add-task: pass
- flow 04-complete-task: pass
- flow 05-appearance: pass
- crawler: time ran out before 1 of 3 controls
- crawler: tapped 2 controls; 0 changed nothing; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="ios/fieldnotes/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="ios/fieldnotes/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="ios/fieldnotes/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="ios/fieldnotes/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-To-do | crawl-02-Done | crawl-99-scrolled | fieldnotes-01-open |
|---|---|---|---|
| <img src="ios/fieldnotes/shots/crawl-01-To-do.png" width="200" alt="crawl-01-To-do.png"> | <img src="ios/fieldnotes/shots/crawl-02-Done.png" width="200" alt="crawl-02-Done.png"> | <img src="ios/fieldnotes/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> | <img src="ios/fieldnotes/shots/fieldnotes-01-open.png" width="200" alt="fieldnotes-01-open.png"> |

| fieldnotes-02-board-loaded | fieldnotes-03-filter-todo | fieldnotes-04-filter-done | fieldnotes-05-typing |
|---|---|---|---|
| <img src="ios/fieldnotes/shots/fieldnotes-02-board-loaded.png" width="200" alt="fieldnotes-02-board-loaded.png"> | <img src="ios/fieldnotes/shots/fieldnotes-03-filter-todo.png" width="200" alt="fieldnotes-03-filter-todo.png"> | <img src="ios/fieldnotes/shots/fieldnotes-04-filter-done.png" width="200" alt="fieldnotes-04-filter-done.png"> | <img src="ios/fieldnotes/shots/fieldnotes-05-typing.png" width="200" alt="fieldnotes-05-typing.png"> |

| fieldnotes-06-task-added | fieldnotes-07-task-ticked | fieldnotes-08-theme-light | fieldnotes-09-theme-bold |
|---|---|---|---|
| <img src="ios/fieldnotes/shots/fieldnotes-06-task-added.png" width="200" alt="fieldnotes-06-task-added.png"> | <img src="ios/fieldnotes/shots/fieldnotes-07-task-ticked.png" width="200" alt="fieldnotes-07-task-ticked.png"> | <img src="ios/fieldnotes/shots/fieldnotes-08-theme-light.png" width="200" alt="fieldnotes-08-theme-light.png"> | <img src="ios/fieldnotes/shots/fieldnotes-09-theme-bold.png" width="200" alt="fieldnotes-09-theme-bold.png"> |

| fieldnotes-10-theme-pastel | fieldnotes-11-theme-dark | step-003-tapOnElement-Open | step-005-tapOnElement-Open |
|---|---|---|---|
| <img src="ios/fieldnotes/shots/fieldnotes-10-theme-pastel.png" width="200" alt="fieldnotes-10-theme-pastel.png"> | <img src="ios/fieldnotes/shots/fieldnotes-11-theme-dark.png" width="200" alt="fieldnotes-11-theme-dark.png"> | <img src="ios/fieldnotes/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="ios/fieldnotes/shots/step-005-tapOnElement-Open.png" width="200" alt="step-005-tapOnElement-Open.png"> |

| step-006-tapOnElement-Continue | step-007-tapOnElement-Got_it | step-008-tapOnElement-Continue | step-009-tapOnElement-Got_it |
|---|---|---|---|
| <img src="ios/fieldnotes/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> | <img src="ios/fieldnotes/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> | <img src="ios/fieldnotes/shots/step-008-tapOnElement-Continue.png" width="200" alt="step-008-tapOnElement-Continue.png"> | <img src="ios/fieldnotes/shots/step-009-tapOnElement-Got_it.png" width="200" alt="step-009-tapOnElement-Got_it.png"> |

### probe

Served: yes. Took 1865s.

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="ios/probe/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="ios/probe/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="ios/probe/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="ios/probe/shots/99-final.png" width="200" alt="99-final.png"> |

| probe-all-modules | probe-audio | probe-blur | probe-device |
|---|---|---|---|
| <img src="ios/probe/shots/probe-all-modules.png" width="200" alt="probe-all-modules.png"> | <img src="ios/probe/shots/probe-audio.png" width="200" alt="probe-audio.png"> | <img src="ios/probe/shots/probe-blur.png" width="200" alt="probe-blur.png"> | <img src="ios/probe/shots/probe-device.png" width="200" alt="probe-device.png"> |

| probe-glass-scrolled | probe-glass | probe-haptics | probe-image |
|---|---|---|---|
| <img src="ios/probe/shots/probe-glass-scrolled.png" width="200" alt="probe-glass-scrolled.png"> | <img src="ios/probe/shots/probe-glass.png" width="200" alt="probe-glass.png"> | <img src="ios/probe/shots/probe-haptics.png" width="200" alt="probe-haptics.png"> | <img src="ios/probe/shots/probe-image.png" width="200" alt="probe-image.png"> |

| probe-location | probe-mesh-gradient | probe-notifications | probe-reanimated |
|---|---|---|---|
| <img src="ios/probe/shots/probe-location.png" width="200" alt="probe-location.png"> | <img src="ios/probe/shots/probe-mesh-gradient.png" width="200" alt="probe-mesh-gradient.png"> | <img src="ios/probe/shots/probe-notifications.png" width="200" alt="probe-notifications.png"> | <img src="ios/probe/shots/probe-reanimated.png" width="200" alt="probe-reanimated.png"> |

| probe-storage | probe-svg | probe-swiftui-glass-sheet | probe-swiftui-glass |
|---|---|---|---|
| <img src="ios/probe/shots/probe-storage.png" width="200" alt="probe-storage.png"> | <img src="ios/probe/shots/probe-svg.png" width="200" alt="probe-svg.png"> | <img src="ios/probe/shots/probe-swiftui-glass-sheet.png" width="200" alt="probe-swiftui-glass-sheet.png"> | <img src="ios/probe/shots/probe-swiftui-glass.png" width="200" alt="probe-swiftui-glass.png"> |

| probe-symbols | probe-webview | step-003-scrollUntilVisible-open-flash-list | step-003-tapOnElement-Continue |
|---|---|---|---|
| <img src="ios/probe/shots/probe-symbols.png" width="200" alt="probe-symbols.png"> | <img src="ios/probe/shots/probe-webview.png" width="200" alt="probe-webview.png"> | <img src="ios/probe/shots/step-003-scrollUntilVisible-open-flash-list.png" width="200" alt="step-003-scrollUntilVisible-open-flash-list.png"> | <img src="ios/probe/shots/step-003-tapOnElement-Continue.png" width="200" alt="step-003-tapOnElement-Continue.png"> |

| step-003-tapOnElement-Open | step-006-tapOnElement-Continue | step-007-tapOnElement-Got_it | step-007-tapOnElement-open-glass |
|---|---|---|---|
| <img src="ios/probe/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="ios/probe/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> | <img src="ios/probe/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> | <img src="ios/probe/shots/step-007-tapOnElement-open-glass.png" width="200" alt="step-007-tapOnElement-open-glass.png"> |

| step-019-tapOnElement-Close_sheet |
|---|
| <img src="ios/probe/shots/step-019-tapOnElement-Close_sheet.png" width="200" alt="step-019-tapOnElement-Close_sheet.png"> |

### probe-vanilla

Served: yes. Took 2068s.
- flow native-tabs: pass

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="ios/probe-vanilla/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="ios/probe-vanilla/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="ios/probe-vanilla/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="ios/probe-vanilla/shots/99-final.png" width="200" alt="99-final.png"> |

| probe-audio | probe-blur | probe-camera | probe-device |
|---|---|---|---|
| <img src="ios/probe-vanilla/shots/probe-audio.png" width="200" alt="probe-audio.png"> | <img src="ios/probe-vanilla/shots/probe-blur.png" width="200" alt="probe-blur.png"> | <img src="ios/probe-vanilla/shots/probe-camera.png" width="200" alt="probe-camera.png"> | <img src="ios/probe-vanilla/shots/probe-device.png" width="200" alt="probe-device.png"> |

| probe-expo-maps | probe-flash-list-scrolled | probe-flash-list | probe-glass-scrolled |
|---|---|---|---|
| <img src="ios/probe-vanilla/shots/probe-expo-maps.png" width="200" alt="probe-expo-maps.png"> | <img src="ios/probe-vanilla/shots/probe-flash-list-scrolled.png" width="200" alt="probe-flash-list-scrolled.png"> | <img src="ios/probe-vanilla/shots/probe-flash-list.png" width="200" alt="probe-flash-list.png"> | <img src="ios/probe-vanilla/shots/probe-glass-scrolled.png" width="200" alt="probe-glass-scrolled.png"> |

| probe-glass | probe-haptics | probe-image-manipulator | probe-image |
|---|---|---|---|
| <img src="ios/probe-vanilla/shots/probe-glass.png" width="200" alt="probe-glass.png"> | <img src="ios/probe-vanilla/shots/probe-haptics.png" width="200" alt="probe-haptics.png"> | <img src="ios/probe-vanilla/shots/probe-image-manipulator.png" width="200" alt="probe-image-manipulator.png"> | <img src="ios/probe-vanilla/shots/probe-image.png" width="200" alt="probe-image.png"> |

| probe-location | probe-mesh-gradient | probe-native-tabs | probe-notifications |
|---|---|---|---|
| <img src="ios/probe-vanilla/shots/probe-location.png" width="200" alt="probe-location.png"> | <img src="ios/probe-vanilla/shots/probe-mesh-gradient.png" width="200" alt="probe-mesh-gradient.png"> | <img src="ios/probe-vanilla/shots/probe-native-tabs.png" width="200" alt="probe-native-tabs.png"> | <img src="ios/probe-vanilla/shots/probe-notifications.png" width="200" alt="probe-notifications.png"> |

| probe-react-native-maps | probe-reanimated | probe-skia | probe-storage |
|---|---|---|---|
| <img src="ios/probe-vanilla/shots/probe-react-native-maps.png" width="200" alt="probe-react-native-maps.png"> | <img src="ios/probe-vanilla/shots/probe-reanimated.png" width="200" alt="probe-reanimated.png"> | <img src="ios/probe-vanilla/shots/probe-skia.png" width="200" alt="probe-skia.png"> | <img src="ios/probe-vanilla/shots/probe-storage.png" width="200" alt="probe-storage.png"> |

| probe-svg | probe-swiftui-glass-sheet | probe-swiftui-glass | probe-symbols |
|---|---|---|---|
| <img src="ios/probe-vanilla/shots/probe-svg.png" width="200" alt="probe-svg.png"> | <img src="ios/probe-vanilla/shots/probe-swiftui-glass-sheet.png" width="200" alt="probe-swiftui-glass-sheet.png"> | <img src="ios/probe-vanilla/shots/probe-swiftui-glass.png" width="200" alt="probe-swiftui-glass.png"> | <img src="ios/probe-vanilla/shots/probe-symbols.png" width="200" alt="probe-symbols.png"> |

| step-003-scrollUntilVisible-open-all-modules | step-003-tapOnElement-Continue | step-003-tapOnElement-Open | step-006-tapOnElement-Continue |
|---|---|---|---|
| <img src="ios/probe-vanilla/shots/step-003-scrollUntilVisible-open-all-modules.png" width="200" alt="step-003-scrollUntilVisible-open-all-modules.png"> | <img src="ios/probe-vanilla/shots/step-003-tapOnElement-Continue.png" width="200" alt="step-003-tapOnElement-Continue.png"> | <img src="ios/probe-vanilla/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="ios/probe-vanilla/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> |

| step-007-tapOnElement-Got_it | step-007-tapOnElement-open-swiftui-glass | step-022-scrollUntilVisible-open-webview | vanilla-native-tabs-glass |
|---|---|---|---|
| <img src="ios/probe-vanilla/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> | <img src="ios/probe-vanilla/shots/step-007-tapOnElement-open-swiftui-glass.png" width="200" alt="step-007-tapOnElement-open-swiftui-glass.png"> | <img src="ios/probe-vanilla/shots/step-022-scrollUntilVisible-open-webview.png" width="200" alt="step-022-scrollUntilVisible-open-webview.png"> | <img src="ios/probe-vanilla/shots/vanilla-native-tabs-glass.png" width="200" alt="vanilla-native-tabs-glass.png"> |

### starter

Served: yes. Took 928s.
- flow 01-open: pass
- flow 02-switch: pass
- crawler: tapped 1 controls; 0 changed nothing; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="ios/starter/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="ios/starter/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="ios/starter/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="ios/starter/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-Quiet-mode | crawl-99-scrolled | starter-01-open | starter-02-quiet-on |
|---|---|---|---|
| <img src="ios/starter/shots/crawl-01-Quiet-mode.png" width="200" alt="crawl-01-Quiet-mode.png"> | <img src="ios/starter/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> | <img src="ios/starter/shots/starter-01-open.png" width="200" alt="starter-01-open.png"> | <img src="ios/starter/shots/starter-02-quiet-on.png" width="200" alt="starter-02-quiet-on.png"> |

| starter-03-quiet-off | step-003-tapOnElement-Open | step-005-tapOnElement-Open | step-006-assertCondition-Sounds_off |
|---|---|---|---|
| <img src="ios/starter/shots/starter-03-quiet-off.png" width="200" alt="starter-03-quiet-off.png"> | <img src="ios/starter/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="ios/starter/shots/step-005-tapOnElement-Open.png" width="200" alt="step-005-tapOnElement-Open.png"> | <img src="ios/starter/shots/step-006-assertCondition-Sounds_off.png" width="200" alt="step-006-assertCondition-Sounds_off.png"> |

| step-006-tapOnElement-Continue | step-007-tapOnElement-Got_it | step-008-tapOnElement-Continue | step-009-tapOnElement-Got_it |
|---|---|---|---|
| <img src="ios/starter/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> | <img src="ios/starter/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> | <img src="ios/starter/shots/step-008-tapOnElement-Continue.png" width="200" alt="step-008-tapOnElement-Continue.png"> | <img src="ios/starter/shots/step-009-tapOnElement-Got_it.png" width="200" alt="step-009-tapOnElement-Got_it.png"> |

### stillwave

Served: yes. Took 939s.
- crawler: time ran out before 5 of 7 controls
- crawler: tapped 2 controls; 0 changed nothing; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="ios/stillwave/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="ios/stillwave/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="ios/stillwave/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="ios/stillwave/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-Shuffle | crawl-02-Next | crawl-99-scrolled | step-008-tapOnElement-Continue |
|---|---|---|---|
| <img src="ios/stillwave/shots/crawl-01-Shuffle.png" width="200" alt="crawl-01-Shuffle.png"> | <img src="ios/stillwave/shots/crawl-02-Next.png" width="200" alt="crawl-02-Next.png"> | <img src="ios/stillwave/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> | <img src="ios/stillwave/shots/step-008-tapOnElement-Continue.png" width="200" alt="step-008-tapOnElement-Continue.png"> |

| step-009-tapOnElement-Got_it |
|---|
| <img src="ios/stillwave/shots/step-009-tapOnElement-Got_it.png" width="200" alt="step-009-tapOnElement-Got_it.png"> |

## Android emulator

### fieldnotes

Served: yes. Took 308s.
- flow 01-open: pass
- flow 02-filters: pass
- flow 03-add-task: pass
- flow 04-complete-task: pass
- flow 05-appearance: pass
- crawler: tapped 3 controls; 0 changed nothing; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/fieldnotes/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/fieldnotes/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/fieldnotes/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/fieldnotes/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-To-do | crawl-02-Done | crawl-03-All-tasks | crawl-99-scrolled |
|---|---|---|---|
| <img src="android/fieldnotes/shots/crawl-01-To-do.png" width="200" alt="crawl-01-To-do.png"> | <img src="android/fieldnotes/shots/crawl-02-Done.png" width="200" alt="crawl-02-Done.png"> | <img src="android/fieldnotes/shots/crawl-03-All-tasks.png" width="200" alt="crawl-03-All-tasks.png"> | <img src="android/fieldnotes/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> |

| fieldnotes-01-open | fieldnotes-02-board-loaded | fieldnotes-03-filter-todo | fieldnotes-04-filter-done |
|---|---|---|---|
| <img src="android/fieldnotes/shots/fieldnotes-01-open.png" width="200" alt="fieldnotes-01-open.png"> | <img src="android/fieldnotes/shots/fieldnotes-02-board-loaded.png" width="200" alt="fieldnotes-02-board-loaded.png"> | <img src="android/fieldnotes/shots/fieldnotes-03-filter-todo.png" width="200" alt="fieldnotes-03-filter-todo.png"> | <img src="android/fieldnotes/shots/fieldnotes-04-filter-done.png" width="200" alt="fieldnotes-04-filter-done.png"> |

| fieldnotes-05-typing | fieldnotes-06-task-added | fieldnotes-07-task-ticked | fieldnotes-08-theme-light |
|---|---|---|---|
| <img src="android/fieldnotes/shots/fieldnotes-05-typing.png" width="200" alt="fieldnotes-05-typing.png"> | <img src="android/fieldnotes/shots/fieldnotes-06-task-added.png" width="200" alt="fieldnotes-06-task-added.png"> | <img src="android/fieldnotes/shots/fieldnotes-07-task-ticked.png" width="200" alt="fieldnotes-07-task-ticked.png"> | <img src="android/fieldnotes/shots/fieldnotes-08-theme-light.png" width="200" alt="fieldnotes-08-theme-light.png"> |

| fieldnotes-09-theme-bold | fieldnotes-10-theme-pastel | fieldnotes-11-theme-dark | step-003-tapOnElement-Open |
|---|---|---|---|
| <img src="android/fieldnotes/shots/fieldnotes-09-theme-bold.png" width="200" alt="fieldnotes-09-theme-bold.png"> | <img src="android/fieldnotes/shots/fieldnotes-10-theme-pastel.png" width="200" alt="fieldnotes-10-theme-pastel.png"> | <img src="android/fieldnotes/shots/fieldnotes-11-theme-dark.png" width="200" alt="fieldnotes-11-theme-dark.png"> | <img src="android/fieldnotes/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> |

| step-005-tapOnElement-Open | step-006-tapOnElement-Continue | step-007-tapOnElement-Got_it | step-008-tapOnElement-Continue |
|---|---|---|---|
| <img src="android/fieldnotes/shots/step-005-tapOnElement-Open.png" width="200" alt="step-005-tapOnElement-Open.png"> | <img src="android/fieldnotes/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> | <img src="android/fieldnotes/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> | <img src="android/fieldnotes/shots/step-008-tapOnElement-Continue.png" width="200" alt="step-008-tapOnElement-Continue.png"> |

| step-009-tapOnElement-Got_it |
|---|
| <img src="android/fieldnotes/shots/step-009-tapOnElement-Got_it.png" width="200" alt="step-009-tapOnElement-Got_it.png"> |

### probe

Served: yes. Took 531s.

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/probe/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/probe/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/probe/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/probe/shots/99-final.png" width="200" alt="99-final.png"> |

| probe-all-modules | probe-audio | probe-blur | probe-compose |
|---|---|---|---|
| <img src="android/probe/shots/probe-all-modules.png" width="200" alt="probe-all-modules.png"> | <img src="android/probe/shots/probe-audio.png" width="200" alt="probe-audio.png"> | <img src="android/probe/shots/probe-blur.png" width="200" alt="probe-blur.png"> | <img src="android/probe/shots/probe-compose.png" width="200" alt="probe-compose.png"> |

| probe-device | probe-flash-list-scrolled | probe-flash-list | probe-glass-scrolled |
|---|---|---|---|
| <img src="android/probe/shots/probe-device.png" width="200" alt="probe-device.png"> | <img src="android/probe/shots/probe-flash-list-scrolled.png" width="200" alt="probe-flash-list-scrolled.png"> | <img src="android/probe/shots/probe-flash-list.png" width="200" alt="probe-flash-list.png"> | <img src="android/probe/shots/probe-glass-scrolled.png" width="200" alt="probe-glass-scrolled.png"> |

| probe-glass | probe-haptics | probe-image | probe-location |
|---|---|---|---|
| <img src="android/probe/shots/probe-glass.png" width="200" alt="probe-glass.png"> | <img src="android/probe/shots/probe-haptics.png" width="200" alt="probe-haptics.png"> | <img src="android/probe/shots/probe-image.png" width="200" alt="probe-image.png"> | <img src="android/probe/shots/probe-location.png" width="200" alt="probe-location.png"> |

| probe-notifications | probe-reanimated | probe-storage | probe-svg |
|---|---|---|---|
| <img src="android/probe/shots/probe-notifications.png" width="200" alt="probe-notifications.png"> | <img src="android/probe/shots/probe-reanimated.png" width="200" alt="probe-reanimated.png"> | <img src="android/probe/shots/probe-storage.png" width="200" alt="probe-storage.png"> | <img src="android/probe/shots/probe-svg.png" width="200" alt="probe-svg.png"> |

| probe-symbols | probe-webview | step-003-tapOnElement-Continue | step-003-tapOnElement-Open |
|---|---|---|---|
| <img src="android/probe/shots/probe-symbols.png" width="200" alt="probe-symbols.png"> | <img src="android/probe/shots/probe-webview.png" width="200" alt="probe-webview.png"> | <img src="android/probe/shots/step-003-tapOnElement-Continue.png" width="200" alt="step-003-tapOnElement-Continue.png"> | <img src="android/probe/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> |

| step-006-tapOnElement-Continue | step-007-tapOnElement-Got_it | step-087-tapOnElement-open-reanimated |
|---|---|---|
| <img src="android/probe/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> | <img src="android/probe/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> | <img src="android/probe/shots/step-087-tapOnElement-open-reanimated.png" width="200" alt="step-087-tapOnElement-open-reanimated.png"> |

### probe-vanilla

Served: yes. Took 722s.
- flow native-tabs: pass

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/probe-vanilla/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/probe-vanilla/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/probe-vanilla/shots/99-final.png" width="200" alt="99-final.png"> |

| probe-all-modules | probe-audio | probe-blur | probe-camera |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-all-modules.png" width="200" alt="probe-all-modules.png"> | <img src="android/probe-vanilla/shots/probe-audio.png" width="200" alt="probe-audio.png"> | <img src="android/probe-vanilla/shots/probe-blur.png" width="200" alt="probe-blur.png"> | <img src="android/probe-vanilla/shots/probe-camera.png" width="200" alt="probe-camera.png"> |

| probe-compose | probe-device | probe-expo-maps | probe-flash-list-scrolled |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-compose.png" width="200" alt="probe-compose.png"> | <img src="android/probe-vanilla/shots/probe-device.png" width="200" alt="probe-device.png"> | <img src="android/probe-vanilla/shots/probe-expo-maps.png" width="200" alt="probe-expo-maps.png"> | <img src="android/probe-vanilla/shots/probe-flash-list-scrolled.png" width="200" alt="probe-flash-list-scrolled.png"> |

| probe-flash-list | probe-glass-scrolled | probe-glass | probe-haptics |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-flash-list.png" width="200" alt="probe-flash-list.png"> | <img src="android/probe-vanilla/shots/probe-glass-scrolled.png" width="200" alt="probe-glass-scrolled.png"> | <img src="android/probe-vanilla/shots/probe-glass.png" width="200" alt="probe-glass.png"> | <img src="android/probe-vanilla/shots/probe-haptics.png" width="200" alt="probe-haptics.png"> |

| probe-image-manipulator | probe-image | probe-location | probe-native-tabs |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-image-manipulator.png" width="200" alt="probe-image-manipulator.png"> | <img src="android/probe-vanilla/shots/probe-image.png" width="200" alt="probe-image.png"> | <img src="android/probe-vanilla/shots/probe-location.png" width="200" alt="probe-location.png"> | <img src="android/probe-vanilla/shots/probe-native-tabs.png" width="200" alt="probe-native-tabs.png"> |

| probe-notifications | probe-react-native-maps | probe-reanimated | probe-skia |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-notifications.png" width="200" alt="probe-notifications.png"> | <img src="android/probe-vanilla/shots/probe-react-native-maps.png" width="200" alt="probe-react-native-maps.png"> | <img src="android/probe-vanilla/shots/probe-reanimated.png" width="200" alt="probe-reanimated.png"> | <img src="android/probe-vanilla/shots/probe-skia.png" width="200" alt="probe-skia.png"> |

| probe-storage | probe-svg | probe-symbols | probe-webview |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/probe-storage.png" width="200" alt="probe-storage.png"> | <img src="android/probe-vanilla/shots/probe-svg.png" width="200" alt="probe-svg.png"> | <img src="android/probe-vanilla/shots/probe-symbols.png" width="200" alt="probe-symbols.png"> | <img src="android/probe-vanilla/shots/probe-webview.png" width="200" alt="probe-webview.png"> |

| step-003-tapOnElement-Continue | step-003-tapOnElement-Open | step-006-tapOnElement-Continue | step-007-tapOnElement-Got_it |
|---|---|---|---|
| <img src="android/probe-vanilla/shots/step-003-tapOnElement-Continue.png" width="200" alt="step-003-tapOnElement-Continue.png"> | <img src="android/probe-vanilla/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="android/probe-vanilla/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> | <img src="android/probe-vanilla/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> |

| vanilla-native-tabs-glass |
|---|
| <img src="android/probe-vanilla/shots/vanilla-native-tabs-glass.png" width="200" alt="vanilla-native-tabs-glass.png"> |

### starter

Served: yes. Took 150s.
- flow 01-open: pass
- flow 02-switch: pass
- crawler: tapped 1 controls; 0 changed nothing; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/starter/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/starter/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/starter/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/starter/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-Quiet-mode | crawl-99-scrolled | starter-01-open | starter-02-quiet-on |
|---|---|---|---|
| <img src="android/starter/shots/crawl-01-Quiet-mode.png" width="200" alt="crawl-01-Quiet-mode.png"> | <img src="android/starter/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> | <img src="android/starter/shots/starter-01-open.png" width="200" alt="starter-01-open.png"> | <img src="android/starter/shots/starter-02-quiet-on.png" width="200" alt="starter-02-quiet-on.png"> |

| starter-03-quiet-off | step-003-tapOnElement-Open | step-005-tapOnElement-Open | step-006-tapOnElement-Continue |
|---|---|---|---|
| <img src="android/starter/shots/starter-03-quiet-off.png" width="200" alt="starter-03-quiet-off.png"> | <img src="android/starter/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="android/starter/shots/step-005-tapOnElement-Open.png" width="200" alt="step-005-tapOnElement-Open.png"> | <img src="android/starter/shots/step-006-tapOnElement-Continue.png" width="200" alt="step-006-tapOnElement-Continue.png"> |

| step-007-tapOnElement-Got_it | step-008-tapOnElement-Continue | step-009-tapOnElement-Got_it |
|---|---|---|
| <img src="android/starter/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> | <img src="android/starter/shots/step-008-tapOnElement-Continue.png" width="200" alt="step-008-tapOnElement-Continue.png"> | <img src="android/starter/shots/step-009-tapOnElement-Got_it.png" width="200" alt="step-009-tapOnElement-Got_it.png"> |

### stillwave

Served: yes. Took 211s.
- crawler: tapped 7 controls; 0 changed nothing; error screens: 0

| 00-open-prompt | 01-opened | 02-ready | 99-final |
|---|---|---|---|
| <img src="android/stillwave/shots/00-open-prompt.png" width="200" alt="00-open-prompt.png"> | <img src="android/stillwave/shots/01-opened.png" width="200" alt="01-opened.png"> | <img src="android/stillwave/shots/02-ready.png" width="200" alt="02-ready.png"> | <img src="android/stillwave/shots/99-final.png" width="200" alt="99-final.png"> |

| crawl-01-Shuffle | crawl-02-Next | crawl-03-Previous | crawl-04-Play |
|---|---|---|---|
| <img src="android/stillwave/shots/crawl-01-Shuffle.png" width="200" alt="crawl-01-Shuffle.png"> | <img src="android/stillwave/shots/crawl-02-Next.png" width="200" alt="crawl-02-Next.png"> | <img src="android/stillwave/shots/crawl-03-Previous.png" width="200" alt="crawl-03-Previous.png"> | <img src="android/stillwave/shots/crawl-04-Play.png" width="200" alt="crawl-04-Play.png"> |

| crawl-05-Repeat-off | crawl-06-Add-to-favorites | crawl-07-Open-queue | crawl-99-scrolled |
|---|---|---|---|
| <img src="android/stillwave/shots/crawl-05-Repeat-off.png" width="200" alt="crawl-05-Repeat-off.png"> | <img src="android/stillwave/shots/crawl-06-Add-to-favorites.png" width="200" alt="crawl-06-Add-to-favorites.png"> | <img src="android/stillwave/shots/crawl-07-Open-queue.png" width="200" alt="crawl-07-Open-queue.png"> | <img src="android/stillwave/shots/crawl-99-scrolled.png" width="200" alt="crawl-99-scrolled.png"> |

| step-003-tapOnElement-Open | step-007-tapOnElement-Got_it |
|---|---|
| <img src="android/stillwave/shots/step-003-tapOnElement-Open.png" width="200" alt="step-003-tapOnElement-Open.png"> | <img src="android/stillwave/shots/step-007-tapOnElement-Got_it.png" width="200" alt="step-007-tapOnElement-Got_it.png"> |

## Caching

The emulator and the simulator are not rebuilt from scratch each run. actions/cache keeps the Android system image and a booted AVD snapshot, Maestro, Expo Go downloads, and Jenzi's staged Expo SDK (keyed on the files that decide what is staged). The iOS simulator ships with the macos-26 runner image, so it only needs a boot.
