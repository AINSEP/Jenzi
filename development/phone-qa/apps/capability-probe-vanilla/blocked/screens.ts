import type { ProbeScreen } from '../probe/kit';

// Packages Jenzi's phone preview refuses (features/preview/src/server/expo-go-modules.ts expoGoExcluded).
export const blocked: ProbeScreen[] = [
  { id: 'native-tabs', title: 'Native tabs (see the tab bar)', pkg: 'expo-router/native-tabs', load: () => require('./NativeTabs') },
  { id: 'camera', title: 'Camera', pkg: 'expo-camera', load: () => require('./Camera') },
  { id: 'expo-maps', title: 'Apple / Google map', pkg: 'expo-maps', load: () => require('./ExpoMaps') },
  { id: 'react-native-maps', title: 'MapView', pkg: 'react-native-maps', load: () => require('./RNMaps') },
  { id: 'skia', title: 'Skia canvas', pkg: '@shopify/react-native-skia', load: () => require('./Skia') },
  { id: 'image-manipulator', title: 'Resize an image', pkg: 'expo-image-manipulator', load: () => require('./Manipulator') },
];
