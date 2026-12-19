import { RNHostView } from '@expo/ui';
import { Image, Pressable, Text } from 'react-native';
import icons from '../assets/icons';
import { ink, type RoundButtonProps } from './tokens';

const glyphs: Record<string, string> = icons;

// Android: Expo UI's Icon cannot load these PNG glyphs, so the button is a hosted React Native view.
export default function RoundButton({ icon, label, onPress, size = 44, iconSize = 22, color = ink, background, disabled }: RoundButtonProps) {
  const one = icon === 'repeatOne';
  return <RNHostView matchContents>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
      disabled={disabled} onPress={onPress} style={({ pressed }) => ({
        width: size, height: size, borderRadius: size / 2, backgroundColor: background,
        alignItems: 'center', justifyContent: 'center', opacity: pressed || disabled ? 0.6 : 1,
      })}>
      <Image source={{ uri: glyphs[one ? 'repeat' : icon] }} style={{ width: iconSize, height: iconSize, tintColor: color }} />
      {one && <Text style={{ position: 'absolute', top: 3, right: 6, color, fontSize: 10, fontWeight: '700' }}>1</Text>}
    </Pressable>
  </RNHostView>;
}
