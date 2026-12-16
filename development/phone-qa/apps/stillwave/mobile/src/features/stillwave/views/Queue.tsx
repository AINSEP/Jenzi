import { Button, Column, Row, Spacer, Text } from '@expo/ui';
import Empty from './Empty';
import RoundButton from './RoundButton';
import TrackItem from './TrackItem';
import { muted, type Model } from './tokens';

const section = { color: muted, fontSize: 13, fontWeight: '600' } as const;

export default function Queue({ model: m }: { model: Model }) {
  return <Column spacing={10}>
    <Text textStyle={section}>Now playing</Text>
    <TrackItem model={m} track={m.track} current />
    {m.queued.length > 0 && <Row alignment="center">
      <Text textStyle={section}>Next in queue</Text>
      <Spacer flexible />
      <Button variant="text" onPress={m.clear} label={m.queued.length > 1 ? 'Clear ' + m.queued.length : 'Clear'} />
    </Row>}
    {m.queued.map((entry: any) => <TrackItem key={'queued' + entry.position} model={m} track={entry.track} onPress={() => m.jump(entry)}>
      <RoundButton icon="remove" label={'Remove ' + entry.track.title + ' from queue'} onPress={() => m.remove(entry.position)} />
    </TrackItem>)}
    <Text textStyle={section}>{m.repeat === 'all' ? 'Then, on repeat' : 'Then'}</Text>
    {m.remaining.map((entry: any) => <TrackItem key={'then' + entry.position} model={m} track={entry.track} onPress={() => m.jump(entry)} />)}
    {!m.remaining.length && <Empty title="End of queue" body="In Library, tap ••• and choose Play next." />}
  </Column>;
}
