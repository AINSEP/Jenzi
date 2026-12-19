Control app for development/phone-qa: the same capability screens as ../capability-probe, plus the packages Jenzi
refuses (expo-router native tabs, expo-camera, expo-maps, react-native-maps, Skia, expo-image-manipulator), run with
plain `expo start --go` and no Jenzi code. If a screen works here but not through Jenzi, Jenzi is the blocker.
