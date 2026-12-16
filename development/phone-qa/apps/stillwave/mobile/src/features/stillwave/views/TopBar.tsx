import { Column, Row, Spacer, Text } from '@expo/ui';
import RoundButton from './RoundButton';
import { ink, type Model } from './tokens';

export default function TopBar({ model: m }: { model: Model }) {
  const active = !!m.sleepText;
  return <Row alignment="center">
    <RoundButton icon="library" label="Open library" background="#ffffff91" onPress={() => m.open('library')} />
    <Spacer flexible />
    <Column alignment="center" spacing={3}>
      <Text textStyle={{ color: ink, fontSize: 14, fontWeight: '600' }}>Now Playing</Text>
      {active && <Text textStyle={{ color: '#344954', fontSize: 12 }}>{m.sleepText}</Text>}
    </Column>
    <Spacer flexible />
    <RoundButton icon="timer" label={m.sleepText || 'Sleep timer'} onPress={() => m.open('sleep')}
      color={active ? '#ffffff' : ink} background={active ? ink : '#ffffff91'} />
  </Row>;
}
