import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Boundary, type ProbeScreen } from './kit';

/** A list of capabilities. Each opens its screen; the screen's module loads only when opened. */
export function ProbeApp({ title, screens }: { title: string; screens: ProbeScreen[] }) {
  const [open, setOpen] = useState<ProbeScreen>();
  if (open) {
    let Screen: (() => React.ReactNode) | undefined;
    let loadError: string | undefined;
    try { Screen = open.load().default; }
    catch (error) { loadError = error instanceof Error ? error.message : String(error); }
    return (
      <View style={styles.page}>
        <View style={styles.bar}>
          <Pressable testID="probe-back" accessibilityRole="button" onPress={() => setOpen(undefined)} style={styles.back}>
            <Text style={styles.backText}>Back</Text>
          </Pressable>
          <Text style={styles.barTitle} numberOfLines={1}>{open.title}</Text>
        </View>
        {/* A screen that fills its parent (the glass backdrop) must not cover the bar above, or Back cannot be pressed. */}
        <View style={styles.body}>
          <Boundary>
            {loadError
              ? <View testID="probe-error" style={styles.failed}><Text>FAILED: import {open.pkg}: {loadError.slice(0, 300)}</Text></View>
              : Screen ? <Screen /> : null}
          </Boundary>
        </View>
      </View>
    );
  }
  return (
    <ScrollView testID="probe-list" contentContainerStyle={styles.list}>
      <Text style={styles.title}>{title}</Text>
      {screens.map((screen) => (
        <Pressable key={screen.id} testID={'open-' + screen.id} accessibilityRole="button" onPress={() => setOpen(screen)} style={styles.row}>
          <Text style={styles.rowTitle}>{screen.title}</Text>
          <Text style={styles.rowPkg}>{screen.pkg}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#fff', paddingTop: 54 },
  body: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingBottom: 8 },
  back: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 18, backgroundColor: '#eee' },
  backText: { fontSize: 16, fontWeight: '600' },
  barTitle: { flex: 1, fontSize: 16, fontWeight: '600' },
  failed: { backgroundColor: '#ffd9d6', margin: 16, padding: 10, borderRadius: 10 },
  list: { paddingTop: 64, paddingHorizontal: 16, paddingBottom: 80, gap: 8 },
  title: { fontSize: 24, fontWeight: '700', marginBottom: 8 },
  row: { padding: 14, borderRadius: 12, backgroundColor: '#f2f2f6' },
  rowTitle: { fontSize: 16, fontWeight: '600' },
  rowPkg: { fontSize: 12, color: '#666', marginTop: 2 },
});
