import { Row, Spacer, Text } from '@expo/ui';
import RoundButton from './RoundButton';
import { ink, type Model } from './tokens';

const titles: Record<string, string> = { sleep: 'Sleep timer', queue: 'Queue', library: 'Library' };

export default function SheetHeader({ model: m }: { model: Model }) {
  const title = titles[m.shownSheet];
  return <Row alignment="center" spacing={10}>
    <Text textStyle={{ color: ink, fontSize: 24, fontWeight: '700' }}>{title}</Text>
    <Spacer flexible />
    {m.shownSheet === 'library' && <RoundButton icon="plus" label="Add music from your device"
      color="#ffffff" background={ink} disabled={m.busy} onPress={m.addSongs} />}
    <RoundButton icon="close" label={'Close ' + title} iconSize={18} background="#ffffffab" onPress={m.close} />
  </Row>;
}
