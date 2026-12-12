import { useSyncExternalStore } from 'react';
import { Button, Checkbox, Column, Host, Row, ScrollView, Spacer, Text, TextInput } from '@expo/ui';
import { Platform } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { createDependencies, type AppDependencies } from '../../core/app/dependencies.ts';
import { ErrorBoundary } from '../../core/app/ErrorBoundary.tsx';
import { validateBoardTitle } from '../../core/board-form.ts';
import { filters, maxTitleLength, useTaskList } from '../../core/orchestrator.ts';
import { defaultTheme, themeChoices, themes } from '../../core/theme/tokens.ts';
import { createMobileNavigator, http } from './adapters.ts';
import { useDraftField, usePhoneStyles } from './hooks.ts';

const origin = process.env.EXPO_PUBLIC_BOARD_API ?? (Platform.OS === 'android' ? 'http://10.0.2.2:5414' : 'http://127.0.0.1:5414');
// Expo Go's /--/ prefix is accepted only for this explicitly bound development origin, never from the link.
const dependencies = createDependencies({
  origin, http, navigator: createMobileNavigator({ expoGoOrigin: process.env.EXPO_PUBLIC_EXPO_GO_ORIGIN }),
});

// The phone face uses Expo UI's universal components (native SwiftUI on iPhone, Jetpack Compose on Android).
function Board({ deps }: { deps: AppDependencies }) {
  const model = useTaskList(deps);
  const themeId = model.board?.theme ?? defaultTheme;
  const theme = themes[themeId];
  const s = usePhoneStyles(theme);
  const draft = useDraftField(model.draft);
  const busy = !model.board || model.pending;
  // A stable snapshot subscription: a change between render and subscribe is reconciled by React.
  const intent = useSyncExternalStore(deps.navigator.subscribe, deps.navigator.current);
  const titleCheck = model.draft ? validateBoardTitle({ title: model.draft }) : null;
  const titleError = titleCheck && !titleCheck.ok ? titleCheck.errors.title ?? null : null;
  const opened = intent?.screen === 'boardItem' ? model.board?.tasks.find(task => task.id === intent.itemId) : undefined;
  return <SafeAreaView style={s.safe}><Host style={s.host} colorScheme={themeId === 'glass' ? 'dark' : 'light'} seedColor={theme.colors.primary}>
    <Column alignment="start">
      <Row alignment="center" spacing={8} style={s.header}>
        <Column alignment="center" style={s.logo}><Text textStyle={s.logoText}>≡</Text></Column>
        <Text textStyle={s.brand}>Fieldnotes</Text>
        <Spacer flexible/>
        <Text textStyle={s.tag}>Shared board</Text>
      </Row>
      <ScrollView>
        <Column alignment="start" spacing={12} style={s.body}>
          <Column alignment="start" spacing={6} style={s.hero}>
            <Text textStyle={s.title}>Small steps.</Text>
            <Text textStyle={s.muted}>A running list for the work in front of you.</Text>
            <Row alignment="center"><Text textStyle={s.strong}>Progress</Text><Spacer flexible/><Text textStyle={s.strong}>{`${model.completed} of ${model.total} complete`}</Text></Row>
            <Row testID="board-progress" style={s.track}><Row style={s.bar(model.progress)}/></Row>
          </Column>
          <Text textStyle={s.section}>Tasks</Text>
          <Row spacing={8}>{filters.map(({ id, label }) => <Button key={id} label={label} variant={model.filter === id ? 'filled' : 'outlined'}
            onPress={() => model.setFilter(id)}/>)}</Row>
          <Text textStyle={s.label}>New task</Text>
          <Row alignment="center" spacing={8}>
            <TextInput value={draft} onChangeText={model.setDraft} accessibilityLabel="New task" placeholder="What needs doing?" maxLength={maxTitleLength}
              returnKeyType="done" onSubmitEditing={() => void model.add()} style={s.field} textStyle={s.fieldText}/>
            <Button label="Add task" variant="filled" disabled={busy} onPress={() => void model.add()}/>
          </Row>
          {titleError && <Text textStyle={s.error}>{titleError}</Text>}
          {intent?.screen === 'boardItem' && <Row spacing={8}>
            <Text textStyle={s.label}>{opened ? opened.title : intent.itemId}</Text>
            <Button label="Back to board" variant="outlined" onPress={() => deps.navigator.back()}/>
          </Row>}
          {model.feedback && <Column alignment="center" spacing={6} style={s.state}>
            <Text textStyle={s.error}>{model.feedback.message}</Text>
            <Button label="Retry" variant="outlined" onPress={() => void model.retry()}/>
          </Column>}
          {!model.board && !model.feedback && <Column alignment="center" style={s.state}><Text textStyle={s.muted}>Loading the board…</Text></Column>}
          {model.board && (model.visible.length ? <Column alignment="start" spacing={6}>{model.visible.map((task) =>
            <Row key={task.id} alignment="center" spacing={8} style={s.task}>
              <Checkbox value={task.done} label={task.title} disabled={model.pending} onValueChange={() => void model.toggle(task.id)}/>
              <Spacer flexible/>
              <Text textStyle={s.taskLabel}>{task.label}</Text>
              <Button label="Open" variant="outlined" onPress={() => deps.navigator.navigate({ screen: 'boardItem', itemId: task.id })}/>
            </Row>)}</Column>
            : <Column alignment="center" spacing={6} style={s.state}><Text textStyle={s.stateText}>No tasks here yet</Text>
              <Text textStyle={s.muted}>Add a task or try a different filter.</Text></Column>)}
          <Column alignment="start" spacing={8} style={s.footer}>
            <Text textStyle={s.label}>Appearance</Text>
            <Row spacing={8}>{themeChoices.map((id) => <Button key={id} label={themes[id].short} variant={theme === themes[id] ? 'filled' : 'outlined'}
              disabled={busy} onPress={() => void model.chooseTheme(id)}/>)}</Row>
          </Column>
        </Column>
      </ScrollView>
    </Column>
  </Host></SafeAreaView>;
}

function Fallback({ reset }: { reset: () => void }) {
  const s = usePhoneStyles(themes[defaultTheme]);
  return <SafeAreaView style={s.safe}><Host style={s.host}>
    <Column alignment="center" spacing={8} style={s.state}>
      <Text textStyle={s.stateText}>This board couldn’t open.</Text>
      <Button label="Try again" variant="filled" onPress={reset}/>
    </Column>
  </Host></SafeAreaView>;
}

export default function App() {
  return <SafeAreaProvider><ErrorBoundary errors={dependencies.telemetry.errors} fallback={(reset) => <Fallback reset={reset}/>}>
    <Board deps={dependencies}/>
  </ErrorBoundary></SafeAreaProvider>;
}
