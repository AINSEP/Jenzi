import { Button, Row, Spacer } from '@expo/ui';
import RoundButton from './RoundButton';
import { accent, type Model } from './tokens';

export default function RowMenu({ model: m, track }: { model: Model; track: Model['track'] }) {
  return <Row alignment="center" spacing={8}>
    <Button label="Play next" variant="outlined" onPress={() => m.enqueue(track.id, true)} />
    <Button label="Add to queue" variant="outlined" onPress={() => m.enqueue(track.id, false)} />
    <Spacer flexible />
    <RoundButton icon={track.favorite ? 'liked' : 'heart'} color={accent} onPress={() => m.favorite(track.id)}
      label={track.favorite ? 'Remove from favorites' : 'Add to favorites'} />
  </Row>;
}
