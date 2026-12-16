import { Column, ListItem, Text } from '@expo/ui';
import { muted, paper, type Model } from './tokens';

export default function SleepTimer({ model: m }: { model: Model }) {
  return <Column spacing={8}>
    <Text textStyle={{ color: muted, fontSize: 14 }}>{m.sleepText || 'Music fades out gently, then stops.'}</Text>
    <Column>
      {m.options.map((option: any) => <ListItem key={option.id} onPress={() => m.choose(option)}
        supportingText={m.selected === option.id ? '✓ Selected' : undefined}
        colors={{ containerColor: paper }}>{option.label}</ListItem>)}
    </Column>
  </Column>;
}
