import { useMemo } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { createDependencies } from '../../../packages/core/app/dependencies.ts';
import { ErrorBoundary } from '../../../packages/core/app/ErrorBoundary.tsx';
import { filters, maxTitleLength, useTaskList, type Dependencies } from '../../../packages/core/orchestrator.ts';
import { defaultTheme, themeChoices, themes, type Theme } from '../../../packages/core/theme/tokens.ts';

const origin = process.env.EXPO_PUBLIC_BOARD_API ?? (Platform.OS === 'android' ? 'http://10.0.2.2:5414' : 'http://127.0.0.1:5414');
const dependencies = createDependencies({ origin, fetcher: globalThis.fetch.bind(globalThis) });

function nativeStyles(theme: Theme) {
  const c = theme.colors;
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.bg },
    body: { padding: 14, paddingBottom: 20, gap: 10 },
    header: { paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: theme.outline, borderBottomColor: c.border, backgroundColor: theme.card, flexDirection: 'row', alignItems: 'center', gap: 9 },
    logo: { width: 29, height: 29, borderRadius: 8, backgroundColor: c.primary, color: c.primaryInk, textAlign: 'center', textAlignVertical: 'center', lineHeight: 29, fontSize: 17, fontWeight: '900' },
    brand: { color: c.text, fontSize: 17, fontWeight: '800', letterSpacing: -.55 },
    tag: { marginLeft: 'auto', color: c.muted, fontSize: 9, letterSpacing: 1.15, fontWeight: '800' },
    hero: { overflow: 'hidden', padding: 15, borderRadius: theme.radius, backgroundColor: theme.hero, borderColor: c.border, borderWidth: theme.outline },
    orb: { position: 'absolute', borderRadius: 180, width: 180, height: 180, right: -58, top: -51, backgroundColor: theme.glow, opacity: .48 },
    ring: { position: 'absolute', borderRadius: 120, width: 150, height: 88, right: -19, top: 12, borderWidth: 1, borderColor: c.muted, opacity: .55, transform: [{ rotate: '-32deg' }] },
    ringTwo: { transform: [{ rotate: '-14deg' }] },
    kicker: { color: c.muted, fontSize: 9, letterSpacing: 1, fontWeight: '800' },
    title: { color: c.text, fontSize: 38, lineHeight: 38, letterSpacing: -2.6, fontWeight: '800', marginTop: 8, marginBottom: 5 },
    muted: { color: c.muted, fontSize: 12 },
    progressLabel: { color: c.text, fontSize: 11, fontWeight: '700' },
    progress: { marginTop: 5, height: 5, borderRadius: 12, backgroundColor: c.border, overflow: 'hidden' },
    bar: { height: 5, backgroundColor: c.primary, borderRadius: 12 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    spread: { justifyContent: 'space-between', flexWrap: 'wrap' },
    section: { color: c.text, fontSize: 20, letterSpacing: -.6, fontWeight: '800' },
    field: { flex: 1, minWidth: 0, borderColor: c.border, borderWidth: theme.outline, borderRadius: Math.max(4,theme.radius * .55), paddingHorizontal: 8, minHeight: 39, color: c.text, backgroundColor: theme.card, fontSize: 13 },
    button: { minHeight: 39, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10, borderRadius: Math.max(4,theme.radius * .55), backgroundColor: c.primary },
    buttonText: { color: c.primaryInk, fontWeight: '800', fontSize: 12 },
    chip: { backgroundColor: c.surface, borderColor: c.border, borderWidth: theme.outline, minHeight: 29, paddingHorizontal: 6, borderRadius: Math.max(4,theme.radius * .55), justifyContent: 'center' },
    chipActive: { backgroundColor: theme.soft, borderColor: c.primary },
    chipText: { color: c.text, fontSize: 10, fontWeight: '600' },
    disabled: { opacity: .56 },
    tasks: { gap: 5 },
    task: { minHeight: 40, paddingHorizontal: 8, paddingVertical: 5, backgroundColor: theme.card, borderWidth: theme.outline, borderColor: c.border, borderRadius: Math.max(5,theme.radius * .65) },
    check: { borderWidth: 1, borderColor: c.muted, borderRadius: 4, width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
    checked: { borderColor: c.primary, backgroundColor: c.primary },
    tick: { color: c.primaryInk, fontSize: 11, fontWeight: '900' },
    taskText: { flex: 1, color: c.text, fontSize: 13, fontWeight: '600' },
    done: { color: c.muted, textDecorationLine: 'line-through' },
    taskLabel: { color: c.text, backgroundColor: theme.soft, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2, fontSize: 9, fontWeight: '700' },
    swatch: { width: 8, height: 8, borderRadius: 8, borderWidth: 1, borderColor: c.border },
    state: { backgroundColor: theme.card, borderWidth: theme.outline, borderColor: c.border, borderRadius: theme.radius, padding: 10, alignItems: 'center', gap: 6 },
    stateText: { color: c.text, fontSize: 13, fontWeight: '700' },
    error: { color: c.danger, fontSize: 13, fontWeight: '700' },
    footer: { paddingTop: 7, borderTopWidth: theme.outline, borderTopColor: c.border },
  });
}

function Board({ deps }: { deps: Dependencies }) {
  const model = useTaskList(deps);
  const theme = themes[model.board?.theme ?? defaultTheme];
  const s = useMemo(() => nativeStyles(theme), [theme]);
  return <SafeAreaView style={s.safe}>
    <View style={s.header}>
      <Text style={s.logo} accessibilityElementsHidden>◈</Text>
      <Text style={s.brand}>Fieldnotes</Text><Text style={s.tag}>PHONE WORKSPACE</Text>
    </View>
    <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
      <View style={s.hero}>
        <View style={s.orb}/><View style={s.ring}/><View style={[s.ring,s.ringTwo]}/>
        <Text style={s.kicker}>✦  THE STUDIO BOARD</Text>
        <Text accessibilityRole="header" style={s.title}>Small steps.{ '\n' }Big things.</Text>
        <Text style={s.muted}>A little progress goes a long way.</Text>
        <View style={[s.row,s.spread,{ marginTop: 8 }]}>
          <Text style={s.kicker}>BOARD PROGRESS</Text><Text style={s.progressLabel}>{model.completed} / {model.total} complete</Text>
        </View>
        <View accessibilityRole="progressbar" accessibilityLabel="Board progress" accessibilityValue={{ min: 0, max: 100, now: model.progress }} style={s.progress}>
          <View style={[s.bar,{ width: `${model.progress}%` }]}/>
        </View>
      </View>
      <View style={[s.row,s.spread]}>
        <Text accessibilityRole="header" style={s.section}>Tasks</Text>
        <View style={s.row}>{filters.map(({ id, label }) => <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected:model.filter === id }}
          style={[s.chip,model.filter === id && s.chipActive]} onPress={() => model.setFilter(id)}><Text style={s.chipText}>{label}</Text></Pressable>)}</View>
      </View>
      <View style={s.row}>
        <TextInput accessibilityLabel="New task" placeholder="What needs doing?" placeholderTextColor={theme.colors.muted} style={s.field}
          value={model.draft} maxLength={maxTitleLength} onChangeText={model.setDraft} onSubmitEditing={() => void model.add()} returnKeyType="done"/>
        <Pressable accessibilityRole="button" accessibilityLabel="Add task" disabled={!model.board || model.pending} onPress={() => void model.add()}
          style={[s.button,(!model.board || model.pending) && s.disabled]}><Text style={s.buttonText}>＋ Add task</Text></Pressable>
      </View>
      {model.feedback && <View accessibilityRole="alert" style={s.state}>
        <Text style={s.error}>{model.feedback.message}</Text><Pressable accessibilityRole="button" style={s.chip} onPress={() => void model.retry()}><Text style={s.chipText}>Retry</Text></Pressable>
      </View>}
      {!model.board && !model.feedback && <View accessibilityLiveRegion="polite" style={s.state}>
        <ActivityIndicator color={theme.colors.primary}/><Text style={s.muted}>Loading the board…</Text>
      </View>}
      {model.board && (model.visible.length ? <View style={s.tasks}>{model.visible.map((task) => <Pressable key={task.id} accessibilityRole="checkbox"
        accessibilityLabel={task.title} aria-checked={task.done} accessibilityState={{ checked: task.done, disabled: model.pending }} disabled={model.pending}
        onPress={() => void model.toggle(task.id)} style={[s.row,s.task]}>
          <View style={[s.check, task.done && s.checked]}>{task.done && <Text style={s.tick}>✓</Text>}</View>
          <Text style={[s.taskText,task.done && s.done]}>{task.title}</Text><Text style={s.taskLabel}>{task.label}</Text>
        </Pressable>)}</View> : <View style={s.state}><Text style={s.stateText}>No tasks here yet</Text><Text style={s.muted}>Add a task or try a different filter.</Text></View>)}
      <View style={s.footer}>
        <Text style={s.kicker}>MAKE IT YOURS</Text>
        <View style={[s.row,{ marginTop: 5, flexWrap: 'wrap' }]}>{themeChoices.map((id) => <Pressable key={id} accessibilityRole="button"
          accessibilityLabel={themes[id].name} accessibilityState={{ selected: theme === themes[id] }} disabled={!model.board || model.pending}
          onPress={() => void model.chooseTheme(id)} style={[s.chip,theme === themes[id] && s.chipActive]}>
          <View style={s.row}><View style={[s.swatch,{backgroundColor: themes[id].colors.primary}]}/><Text style={s.chipText}>{themes[id].short}</Text></View>
        </Pressable>)}</View>
      </View>
    </ScrollView>
  </SafeAreaView>;
}

export default function App() {
  const s = useMemo(() => nativeStyles(themes[defaultTheme]), []);
  return <SafeAreaProvider><ErrorBoundary errors={dependencies.telemetry.errors} fallback={(reset) => <SafeAreaView style={s.safe}>
    <View style={s.state}><Text accessibilityRole="header" style={s.stateText}>This board couldn’t open.</Text>
      <Pressable accessibilityRole="button" style={s.button} onPress={reset}><Text style={s.buttonText}>Try again</Text></Pressable></View>
  </SafeAreaView>}><Board deps={dependencies}/></ErrorBoundary></SafeAreaProvider>;
}
