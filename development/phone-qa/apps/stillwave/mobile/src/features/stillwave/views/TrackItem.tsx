import type { ReactNode } from 'react';
import { Button, Column, RNHostView, Row, Spacer, Text } from '@expo/ui';
import { Image, Pressable } from 'react-native';
import { accent, covers, ink, muted, type Model } from './tokens';

type Props = { model: Model; track: Model['track']; onPress?: () => void; current?: boolean; children?: ReactNode };

export default function TrackItem({ model: m, track, onPress, current, children }: Props) {
  const text = <Column spacing={3} style={{ width: m.rowTextWidth }}>
    <Text numberOfLines={1} textStyle={{ color: current ? accent : ink, fontSize: 15, fontWeight: '600' }}>{track.title}</Text>
    <Text numberOfLines={1} textStyle={{ color: muted, fontSize: 13 }}>{track.artist + ' · ' + track.length}</Text>
  </Column>;
  return <Row alignment="center" spacing={8}>
    <RNHostView matchContents>
      <Pressable accessible={false} disabled={!onPress} onPress={onPress}>
        <Image source={{ uri: covers[track.scene] }} style={{ width: 46, height: 46, borderRadius: 12 }} />
      </Pressable>
    </RNHostView>
    {onPress ? <Button variant="text" onPress={onPress}>{text}</Button> : text}
    <Spacer flexible />
    {children}
  </Row>;
}
