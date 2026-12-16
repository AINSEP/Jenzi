import { Column, Row, Spacer, Text } from '@expo/ui';
import RoundButton from './RoundButton';
import { soft, type Model } from './tokens';

export default function QueueCard({ model: m }: { model: Model }) {
  const open = () => m.open('queue');
  return <Row alignment="center" spacing={14} onPress={open}
    style={{ backgroundColor: '#ffffff21', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 12 }}>
    <Column spacing={2} style={{ width: m.contentWidth - 104 }}>
      <Text textStyle={{ color: soft, fontSize: 12 }}>Up next</Text>
      <Text numberOfLines={1} textStyle={{ color: '#ffffff', fontSize: 14, fontWeight: '600' }}>{m.nextTitle}</Text>
    </Column>
    <Spacer flexible />
    <RoundButton icon="queue" label="Open queue" color="#ffffff" onPress={open} />
  </Row>;
}
