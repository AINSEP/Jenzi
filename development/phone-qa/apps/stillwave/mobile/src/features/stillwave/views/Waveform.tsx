import { RNHostView } from '@expo/ui';
import { StyleSheet, View, type GestureResponderEvent } from 'react-native';
import type { Model } from './tokens';

// One React Native waveform on both platforms, so iPhone and Android look the same.
export default function Waveform({ bar }: { bar: Model['seekBar'] }) {
  const scrub = (event: GestureResponderEvent) => bar.scrub(event.nativeEvent.locationX / bar.width);
  return <RNHostView matchContents>
    <View accessible accessibilityRole="adjustable" accessibilityLabel="Seek" accessibilityValue={{ text: bar.text }}
      accessibilityState={{ disabled: bar.disabled }} accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={event => bar.nudge(event.nativeEvent.actionName === 'increment' ? 5 : -5)}
      onStartShouldSetResponder={() => !bar.disabled} onResponderTerminationRequest={() => false}
      onResponderGrant={scrub} onResponderMove={scrub} onResponderRelease={bar.commit} onResponderTerminate={bar.cancel}
      style={[styles.wave, { width: bar.width }]}>
      {bar.peaks.map((level, i) => <View key={i} pointerEvents="none"
        style={[styles.bar, { height: Math.max(4, level * 44) }, i < bar.progress * bar.peaks.length && styles.played]} />)}
    </View>
  </RNHostView>;
}

const styles = StyleSheet.create({
  wave: { flexDirection: 'row', alignItems: 'center', height: 46, gap: 2 },
  bar: { flex: 1, borderRadius: 3, backgroundColor: '#ffffff68' },
  played: { backgroundColor: '#ffffff' },
});
