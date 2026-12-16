import { Column, Text } from '@expo/ui';
import { ink, muted } from './tokens';

export default function Empty({ title, body }: { title: string; body: string }) {
  return <Column alignment="center" spacing={6} style={{ paddingVertical: 24 }}>
    <Text textStyle={{ color: ink, fontSize: 15, fontWeight: '600' }}>{title}</Text>
    <Text textStyle={{ color: muted, fontSize: 13, textAlign: 'center' }}>{body}</Text>
  </Column>;
}
