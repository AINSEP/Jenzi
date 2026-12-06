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
    body: { padding: 16, paddingBottom: 24, gap: 12 },
    header: { minHeight: 54, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: theme.outline, borderBottomColor: c.border, flexDirection: 'row', alignItems: 'center', gap: 8 },
    logo: { width: 26, height: 26, borderRadius: 6, backgroundColor: theme.soft, color: c.primary, textAlign: 'center', textAlignVertical: 'center', lineHeight: 26, fontSize: 17, fontWeight: '700' },
    brand: { color: c.text, fontSize: 17, fontWeight: '700', letterSpacing: -.3 },
    tag: { marginLeft: 'auto', color: c.muted, fontSize: 12 },
    hero: { padding: 16, borderRadius: theme.radius, backgroundColor: theme.hero, borderColor: c.border, borderWidth: theme.outline },
    title: { color: c.text, fontSize: 32, lineHeight: 37, letterSpacing: -1.2, fontWeight: '700', marginBottom: 4 },
    muted: { color: c.muted, fontSize: 14, lineHeight: 20 },
    progressLabel: { color: c.text, fontSize: 12, fontWeight: '600' },
    progress: { marginTop: 6, height: 5, borderRadius: 4, backgroundColor: c.border, overflow: 'hidden' },
    bar: { height: 5, backgroundColor: c.primary, borderRadius: 4 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    spread: { justifyContent: 'space-between', flexWrap: 'wrap' },
    section: { color: c.text, fontSize: 20, letterSpacing: -.4, fontWeight: '700' },
    label: { color: c.text, fontSize: 13, fontWeight: '600' },
    field: { flex: 1, minWidth: 88, borderColor: c.border, borderWidth: theme.outline, borderRadius: Math.max(4,theme.radius * .55), paddingHorizontal: 10, minHeight: 48, color: c.text, backgroundColor: theme.card, fontSize: 16 },
    button: { minHeight: 48, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, borderRadius: Math.max(4,theme.radius * .55), backgroundColor: c.primary },
    buttonText: { color: c.primaryInk, fontWeight: '700', fontSize: 14 },
    chip: { backgroundColor: theme.card, borderColor: c.border, borderWidth: theme.outline, minHeight: 44, minWidth: 44, paddingHorizontal: 9, borderRadius: Math.max(4,theme.radius * .55), justifyContent: 'center', alignItems: 'center' },
    chipActive: { backgroundColor: theme.soft, borderColor: c.primary },
    chipText: { color: c.text, fontSize: 12, fontWeight: '600' },
    disabled: { opacity: .56 },
    tasks: { gap: 6 },
    task: { minHeight: 48, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: theme.card, borderWidth: theme.outline, borderColor: c.border, borderRadius: Math.max(5,theme.radius * .65) },
    check: { borderWidth: 1, borderColor: c.muted, borderRadius: 4, width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
    checked: { borderColor: c.primary, backgroundColor: c.primary },
    tick: { color: c.primaryInk, fontSize: 11, fontWeight: '900' },
    taskText: { flex: 1, color: c.text, fontSize: 14, fontWeight: '500' },
    done: { color: c.muted, textDecorationLine: 'line-through' },
    taskLabel: { color: c.muted, fontSize: 11, fontWeight: '600' },
    swatch: { width: 8, height: 8, borderRadius: 8, borderWidth: 1, borderColor: c.border },
    state: { backgroundColor: theme.card, borderWidth: theme.outline, borderColor: c.border, borderRadius: theme.radius, padding: 10, alignItems: 'center', gap: 6 },
    stateText: { color: c.text, fontSize: 13, fontWeight: '700' },
    error: { color: c.danger, fontSize: 13, fontWeight: '700' },
    footer: { marginTop: 4, paddingTop: 12, borderTopWidth: theme.outline, borderTopColor: c.border, gap: 8 },
  });
}

function Board({ deps }: { deps: Dependencies }) {
  const model = useTaskList(deps);
  const theme = themes[model.board?.theme ?? defaultTheme];
  const s = useMemo(() => nativeStyles(theme), [theme]);
  return <SafeAreaView style={s.safe}>
    <View style={s.header}>
      <Text style={s.logo} aria-hidden accessibilityElementsHidden>≡</Text>
      <Text style={s.brand}>Fieldnotes</Text><Text style={s.tag}>Shared board</Text>
    </View>
    <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
      <View style={s.hero}>
        <Text accessibilityRole="header" style={s.title}>Small steps.</Text>
        <Text style={s.muted}>A running list for the work in front of you.</Text>
        <View style={[s.row,s.spread,{ marginTop: 12 }]}>
          <Text style={s.progressLabel}>Progress</Text><Text style={s.progressLabel}>{model.completed} of {model.total} complete</Text>
        </View>
        <View accessibilityRole="progressbar" accessibilityLabel="Board progress" accessibilityValue={{ min: 0, max: 100, now: model.progress }} style={s.progress}>
          <View style={[s.bar,{ width: `${model.progress}%` }]}/>
        </View>
      </View>
      <Text accessibilityRole="header" style={s.section}>Tasks</Text>
      <View style={[s.row, { flexWrap: 'wrap' }]}>{filters.map(({ id, label }) => <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected:model.filter === id }}
        style={[s.chip,model.filter === id && s.chipActive]} onPress={() => model.setFilter(id)}><Text style={s.chipText}>{label}</Text></Pressable>)}</View>
      <Text nativeID="new-task-label" style={s.label}>New task</Text>
      <View style={s.row}>
        <TextInput accessibilityLabel="New task" aria-labelledby="new-task-label" placeholder="What needs doing?" placeholderTextColor={theme.colors.muted} style={s.field}
          value={model.draft} maxLength={maxTitleLength} onChangeText={model.setDraft} onSubmitEditing={() => void model.add()} returnKeyType="done"/>
        <Pressable accessibilityRole="button" accessibilityLabel="Add task" disabled={!model.board || model.pending} onPress={() => void model.add()}
          style={[s.button,(!model.board || model.pending) && s.disabled]}><Text style={s.buttonText}>Add task</Text></Pressable>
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
        <Text accessibilityRole="header" style={s.label}>Appearance</Text>
        <View style={[s.row,{ flexWrap: 'wrap' }]}>{themeChoices.map((id) => <Pressable key={id} accessibilityRole="button"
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
