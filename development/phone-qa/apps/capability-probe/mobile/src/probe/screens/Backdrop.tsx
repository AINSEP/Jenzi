import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

/** A loud, busy background, so glass refraction and blur are easy to see in a screenshot. */
export function Backdrop({ children }: { children: ReactNode }) {
  return (
    <View style={StyleSheet.absoluteFill}>
      <LinearGradient colors={['#ff3d77', '#ffb020', '#20d39a', '#2f7bff', '#a347ff']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      {Array.from({ length: 9 }, (_, index) => (
        <Text key={index} style={[styles.stripe, { top: 40 + index * 95, transform: [{ rotate: '-12deg' }] }]}>LIQUID GLASS  LIQUID GLASS</Text>
      ))}
      <View style={[styles.blob, { top: 140, left: -40, backgroundColor: '#00e5ff' }]} />
      <View style={[styles.blob, { top: 420, right: -50, backgroundColor: '#ffef00' }]} />
      <ScrollView contentContainerStyle={styles.content}>{children}</ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  stripe: { position: 'absolute', left: -30, fontSize: 44, fontWeight: '900', color: 'rgba(255,255,255,0.85)', width: 900 },
  blob: { position: 'absolute', width: 220, height: 220, borderRadius: 110, opacity: 0.9 },
  content: { padding: 20, gap: 18, paddingBottom: 120 },
});
