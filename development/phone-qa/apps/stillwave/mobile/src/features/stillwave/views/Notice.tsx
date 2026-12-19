import { Row, Spacer, Text } from '@expo/ui';
import type { Model } from './tokens';

export default function Notice({ model: m }: { model: Model }) {
  if (!m.notice) return null;
  return <Row>
    <Spacer flexible />
    <Row style={{ backgroundColor: '#10202af0', borderRadius: 22, paddingHorizontal: 16, paddingVertical: 10 }}>
      <Text textStyle={{ color: '#ffffff', textAlign: 'center' }}>{m.notice}</Text>
    </Row>
    <Spacer flexible />
  </Row>;
}
