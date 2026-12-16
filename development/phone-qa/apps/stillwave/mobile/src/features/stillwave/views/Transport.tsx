import { Row, Spacer } from '@expo/ui';
import RoundButton from './RoundButton';
import { ink, type Model } from './tokens';

const toggled = (on: boolean) => ({ color: on ? '#ffffff' : '#ffffff99', background: on ? '#ffffff30' : undefined });
const playLabel = ({ playing, status }: { playing: boolean; status: string }) => {
  if (playing) return 'Pause';
  return status === 'loading' ? 'Preparing song' : 'Play';
};

export default function Transport({ model: m }: { model: Model }) {
  return <Row alignment="center">
    <RoundButton icon="shuffle" label={m.shuffle ? 'Shuffle, on' : 'Shuffle'} onPress={m.toggleShuffle} {...toggled(m.shuffle)} />
    <Spacer flexible />
    <RoundButton icon="previous" label="Previous" iconSize={30} color="#ffffff" onPress={m.previous} />
    <Spacer flexible />
    <RoundButton icon={m.playing ? 'pause' : 'play'} label={playLabel(m)} size={m.compact ? 62 : 72} iconSize={31}
      color={ink} background="#ffffff" disabled={m.status === 'loading'} onPress={m.toggle} />
    <Spacer flexible />
    <RoundButton icon="next" label="Next" iconSize={30} color="#ffffff" onPress={m.next} />
    <Spacer flexible />
    <RoundButton icon={m.repeat === 'one' ? 'repeatOne' : 'repeat'} label={'Repeat ' + m.repeat}
      onPress={m.cycleRepeat} {...toggled(m.repeat !== 'off')} />
  </Row>;
}
