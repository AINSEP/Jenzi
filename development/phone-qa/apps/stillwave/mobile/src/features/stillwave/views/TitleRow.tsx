import { Column, Row, Spacer, Text } from '@expo/ui';
import RoundButton from './RoundButton';
import { soft, type Model } from './tokens';

export default function TitleRow({ model: m }: { model: Model }) {
  const { track } = m;
  return <Row alignment="end">
    <Column spacing={4} style={{ width: m.contentWidth - 56 }}>
      <Text numberOfLines={2} textStyle={{ color: '#ffffff', fontSize: m.titleSize, fontWeight: '600', letterSpacing: -1 }}>{track.title}</Text>
      <Text numberOfLines={1} textStyle={{ color: soft, fontSize: 15 }}>{track.artist}</Text>
    </Column>
    <Spacer flexible />
    <RoundButton icon={track.favorite ? 'liked' : 'heart'} color="#ffffff" onPress={() => m.favorite(track.id)}
      label={track.favorite ? 'Remove from favorites' : 'Add to favorites'}
      background={track.favorite ? '#ffffff48' : '#ffffff21'} />
  </Row>;
}
