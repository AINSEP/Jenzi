import { Fragment } from 'react';
import { Button, Column, Row, TextInput } from '@expo/ui';
import Empty from './Empty';
import RoundButton from './RoundButton';
import RowMenu from './RowMenu';
import TrackItem from './TrackItem';
import { ink, muted, type Model } from './tokens';

export default function Library({ model: m }: { model: Model }) {
  return <Column spacing={10}>
    <Row alignment="center" style={{ backgroundColor: '#ffffff', borderRadius: 14, paddingHorizontal: 12 }}>
      <TextInput value={m.search} onChangeText={m.setQuery} placeholder="Search songs and artists"
        placeholderTextColor={muted} accessibilityLabel="Search songs and artists" autoCorrect={false}
        returnKeyType="search" textStyle={{ color: ink, fontSize: 15 }} style={{ width: m.searchWidth }} />
      {!!m.query && <RoundButton icon="close" label="Clear search" iconSize={16} onPress={m.clearSearch} />}
    </Row>
    <Row spacing={8}>
      {m.tabs.map(tab => <Button key={tab.id} label={tab.label} onPress={() => m.setTab(tab.id)}
        variant={tab.id === m.tab ? 'filled' : 'outlined'} />)}
    </Row>
    {!m.items.length && <Empty {...m.empty} />}
    {m.items.length > 0 && <Column spacing={8}>
      {m.items.map(track => <Fragment key={track.id}>
        <TrackItem model={m} track={track} current={track.id === m.track.id} onPress={() => m.activate(track.id)}>
          <RoundButton icon="more" label={'Options for ' + track.title} onPress={() => m.toggleMenu(track.id)} />
        </TrackItem>
        {m.menu === track.id && <RowMenu model={m} track={track} />}
      </Fragment>)}
    </Column>}
  </Column>;
}
