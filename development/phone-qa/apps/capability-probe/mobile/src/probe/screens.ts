import type { ProbeScreen } from './kit';

// One entry per capability. `load` requires the screen only when it opens, so a module that throws on load fails
// its own screen instead of the whole app. Glass screens come first: the owner reviews them first.
export const screens: ProbeScreen[] = [
  { id: 'glass', title: 'Liquid Glass views', pkg: 'expo-glass-effect', load: () => require('./screens/Glass') },
  { id: 'swiftui-glass', title: 'SwiftUI glass buttons and sheet', pkg: '@expo/ui/swift-ui', load: () => require('./screens/SwiftUIGlass') },
  { id: 'blur', title: 'Blur', pkg: 'expo-blur', load: () => require('./screens/Blur') },
  { id: 'mesh-gradient', title: 'Mesh gradient', pkg: 'expo-mesh-gradient', load: () => require('./screens/MeshGradient') },
  { id: 'symbols', title: 'SF Symbols', pkg: 'expo-symbols', load: () => require('./screens/Symbols') },
  { id: 'image', title: 'Remote image', pkg: 'expo-image', load: () => require('./screens/Image') },
  { id: 'audio', title: 'Audio play and pause', pkg: 'expo-audio + expo-file-system', load: () => require('./screens/Audio') },
  { id: 'haptics', title: 'Haptics', pkg: 'expo-haptics', load: () => require('./screens/Haptics') },
  { id: 'notifications', title: 'Local notification', pkg: 'expo-notifications', load: () => require('./screens/Notifications') },
  { id: 'location', title: 'Location permission', pkg: 'expo-location', load: () => require('./screens/Location') },
  { id: 'storage', title: 'SQLite, secure store, files', pkg: 'expo-sqlite + expo-secure-store + expo-file-system', load: () => require('./screens/Storage') },
  { id: 'device', title: 'Device, battery, clipboard, crypto, sensors', pkg: 'expo-device + others', load: () => require('./screens/Device') },
  { id: 'svg', title: 'SVG', pkg: 'react-native-svg', load: () => require('./screens/Svg') },
  { id: 'reanimated', title: 'Reanimated worklet', pkg: 'react-native-reanimated', load: () => require('./screens/Reanimated') },
  { id: 'flash-list', title: '500-row list', pkg: '@shopify/flash-list', load: () => require('./screens/FlashList') },
  { id: 'webview', title: 'WebView', pkg: 'react-native-webview', load: () => require('./screens/WebView') },
  { id: 'compose', title: 'Jetpack Compose (Android)', pkg: '@expo/ui/jetpack-compose', load: () => require('./screens/Compose') },
  { id: 'all-modules', title: 'Load every staged module', pkg: 'bundledNativeModules.json', load: () => require('./screens/AllModules') },
];
