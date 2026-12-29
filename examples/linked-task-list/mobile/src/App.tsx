import { Button, Checkbox, Column, Host, Row, ScrollView, Spacer, Text, TextInput } from '@expo/ui';
import { Platform } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { createDependencies } from '../../core/app/dependencies.ts';
import { ErrorBoundary } from '../../core/app/ErrorBoundary.tsx';
import { filters, maxTitleLength, useTaskList, type Dependencies } from '../../core/orchestrator.ts';
import { defaultTheme, themeChoices, themes } from '../../core/theme/tokens.ts';
import { http } from './adapters.ts';
import { useDraftField, usePhoneStyles } from './hooks.ts';

const origin = process.env.EXPO_PUBLIC_BOARD_API ?? (Platform.OS === 'android' ? 'http://10.0.2.2:5414' : 'http://127.0.0.1:5414');
const dependencies = createDependencies({ origin, http });

// The phone face uses Expo UI's universal components (native SwiftUI on iPhone, Jetpack Compose on Android).
function Board({ deps }: { deps: Dependencies }) {
  const model = useTaskList(deps);
  const themeId = model.board?.theme ?? defaultTheme;
  const theme = themes[themeId];
  const s = usePhoneStyles({ theme });
  const draft = useDraftField({ draft: model.draft });
  const busy = !model.board || model.pending;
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
          {/* The button sits under the field: on Android the field takes a whole row and pushes it off screen. */}
          <TextInput value={draft} onChangeText={model.setDraft} accessibilityLabel="New task" placeholder="What needs doing?" maxLength={maxTitleLength}
            returnKeyType="done" onSubmitEditing={() => void model.add()} style={s.field} textStyle={s.fieldText}/>
          <Button label="Add task" variant="filled" disabled={busy} onPress={() => void model.add()}/>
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
            </Row>)}</Column>
            : <Column alignment="center" spacing={6} style={s.state}><Text textStyle={s.stateText}>No tasks here yet</Text>
              <Text textStyle={s.muted}>Add a task or try a different filter.</Text></Column>)}
          <Column alignment="start" spacing={8} style={s.footer}>
            {/* The theme's id goes on a Row: Expo UI's iPhone Text ignores testID. */}
            <Row testID={`theme-${themeId}`}><Text textStyle={s.label}>Appearance</Text></Row>
            {/* Two to a row: four do not fit a phone, and Android squeezes the last to one letter per line. */}
            {[themeChoices.slice(0, 2), themeChoices.slice(2)].map((pair) => <Row key={pair[0]} spacing={8}>{pair.map((id) =>
              <Button key={id} label={themes[id].short} variant={theme === themes[id] ? 'filled' : 'outlined'}
                disabled={busy} onPress={() => void model.chooseTheme(id)}/>)}</Row>)}
          </Column>
        </Column>
      </ScrollView>
    </Column>
  </Host></SafeAreaView>;
}

function Fallback({ reset }: { reset: () => void }) {
  const s = usePhoneStyles({ theme: themes[defaultTheme] });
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
