import { Column, Host, Row, Spacer, Text } from '@expo/ui';
import { View } from 'react-native';
import Art from './Art';
import Notice from './Notice';
import QueueCard from './QueueCard';
import SeekBar from './SeekBar';
import TitleRow from './TitleRow';
import TopBar from './TopBar';
import Transport from './Transport';
import { soft, type Model } from './tokens';

export default function NowPlaying({ model: m }: { model: Model }) {
  return <View style={{ flex: 1, backgroundColor: m.deep }} accessibilityElementsHidden={!!m.sheet}
    importantForAccessibility={m.sheet ? 'no-hide-descendants' : 'auto'}>
    <Art model={m} />
    <View style={{ flex: 1, width: '100%', maxWidth: 530, alignSelf: 'center', paddingTop: m.insetTop, paddingBottom: m.insetBottom }}>
      <Host style={{ flex: 1 }} colorScheme="dark" seedColor="#ffffff" ignoreSafeArea="all">
        <Column spacing={m.compact ? 8 : 14} style={{ paddingHorizontal: 22 }}>
          <TopBar model={m} />
          {!m.sheet && <Notice model={m} />}
          <Spacer flexible />
          <TitleRow model={m} />
          <SeekBar bar={m.seekBar} />
          <Row>
            <Text textStyle={{ color: soft, fontSize: 12 }}>{m.elapsed}</Text>
            <Spacer flexible />
            <Text textStyle={{ color: soft, fontSize: 12 }}>{m.track.length}</Text>
          </Row>
          <Transport model={m} />
          <QueueCard model={m} />
        </Column>
      </Host>
    </View>
  </View>;
}
