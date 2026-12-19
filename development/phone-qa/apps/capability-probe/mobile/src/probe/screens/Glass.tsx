import { Platform, StyleSheet, Text } from 'react-native';
import { GlassContainer, GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Status, useCheck } from '../kit';
import { Backdrop } from './Backdrop';

export default function Glass() {
  const result = useCheck(() => {
    const live = isLiquidGlassAvailable();
    const api = isGlassEffectAPIAvailable();
    if (Platform.OS === 'ios' && !live) throw new Error(`isLiquidGlassAvailable() is false (API ${api})`);
    return Platform.OS === 'ios' ? `Liquid Glass live (API ${api})` : 'Android: GlassView falls back to a plain view';
  });
  return (
    <Backdrop>
      <Status result={result} />
      <GlassView style={styles.card} glassEffectStyle="regular"><Text style={styles.big}>Regular glass</Text><Text style={styles.small}>GlassView glassEffectStyle="regular"</Text></GlassView>
      <GlassView style={styles.card} glassEffectStyle="clear"><Text style={styles.big}>Clear glass</Text><Text style={styles.small}>glassEffectStyle="clear"</Text></GlassView>
      <GlassView style={styles.card} glassEffectStyle="regular" tintColor="rgba(255,0,120,0.35)"><Text style={styles.big}>Tinted glass</Text><Text style={styles.small}>tintColor pink</Text></GlassView>
      <GlassView style={styles.pill} glassEffectStyle="regular" isInteractive><Text style={styles.big}>Interactive glass button</Text></GlassView>
      <GlassContainer spacing={24} style={styles.row}>
        <GlassView style={styles.circle} isInteractive><Text style={styles.big}>A</Text></GlassView>
        <GlassView style={styles.circle} isInteractive><Text style={styles.big}>B</Text></GlassView>
        <GlassView style={styles.circle} isInteractive><Text style={styles.big}>C</Text></GlassView>
      </GlassContainer>
    </Backdrop>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 28, padding: 22, minHeight: 110 },
  pill: { borderRadius: 40, paddingVertical: 18, alignItems: 'center' },
  row: { flexDirection: 'row', gap: 12, justifyContent: 'center' },
  circle: { width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center' },
  big: { fontSize: 22, fontWeight: '700', color: '#111' },
  small: { fontSize: 13, color: '#222', marginTop: 4 },
});
