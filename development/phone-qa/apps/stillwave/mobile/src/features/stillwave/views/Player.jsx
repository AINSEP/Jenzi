import React, { useRef } from 'react';
import BottomSheet, { BottomSheetScrollView, BottomSheetView } from '@expo/ui/community/bottom-sheet';
import { ActivityIndicator, Animated, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import icons from '../assets/icons';
import lunar from '../../../../../core/stillwave/assets/lunar';
import still from '../../../../../core/stillwave/assets/still';
import afterglow from '../../../../../core/stillwave/assets/afterglow';
import pine from '../../../../../core/stillwave/assets/pine';
import imported from '../../../../../core/stillwave/assets/import';

export const covers = { lunar, still, afterglow, pine, import: imported };
export const shade = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAACgCAMAAAD6i/bwAAAB4FBMVEUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACQixtVAAAAoHRSTlMAAgQGBwkLDQ8RExQWGBocHh8hIyUnKSosLjAyNDU3OTs9PkBCREZHSUtNT1BSVFZXWVtdXmBiY2VnaWpsbm9xc3R2eHl7fX6AgoOFh4iKi42PkJKTlZeYmpudnqCho6WmqKmrrK6vsbK0tbe4ubu8vr/BwsTFxsjJy8zOz9DS09XW19na3N3e4OHi5OXn6Onr7O3v8PHz9Pb3+Pr7/P7/1Hhu9gAAAUpJREFUeAFjYGBgZGBiYGZgYWBlYGNgZ+Bg4GTgYuBm4GHgZeBj4GcQYBBkEGIQZhBhEGUQYxBnkGCQZJBikGaQYZBlkGOQZ1BgUGRQYlBmUGFQZVBjUGfQYNBk0GLQZtBh0GXQY9BnMGAwZDBiMGYwYTBlMGMwZ7BgsGSwYrBmsGGwZbBjsGdwYHBkcGJwZnBhcGVwY3Bn8GDwZPBi8GbwYfBl8GPwZwhgCGQIYghmCGEIZQhjCGeIYIhkiGKIZohhiGWIY4hnSGBIZEhiSGZIYUhlSGNIZ8hgyGTIYshmyGHIZchjyGcoYChkKGIoZihhKGUoYyhnqGCoZKhiqGaoYahlqGOoZ2hgaGRoYmhmaGFoZWhjaGfoYOhk6GLoZuhh6GXoY+hnmMAwkWESw2SGKQxTGaYxTGeYwTCTYRbDbIY5DHMZ5jHMBwCl3DGxDs1o9gAAAABJRU5ErkJggg==';
export const ink = '#10202a', muted = '#52636e', accent = '#1d5b75';
export const ui = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  spread: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  center: { alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },
  label: { color: ink, fontSize: 15, fontWeight: '600' },
  detail: { color: muted, fontSize: 13, marginTop: 3 },
  round: { backgroundColor: '#ffffffab', borderRadius: 24 },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.68, transform: [{ scale: 0.97 }] },
});

export function Icon({ name, color = ink, size = 22 }) {
  return <Image accessible={false} source={{ uri: icons[name] }} style={{ height: size, width: size, tintColor: color }} />;
}

export function Button({ label, icon, color, size, onPress, style, children, selected, disabled }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    accessibilityState={{ selected, disabled }} disabled={disabled}
    style={({ pressed }) => [ui.button, style, pressed && ui.pressed]}>
    {icon && <Icon name={icon} size={size} color={color} />}
    {children}
  </Pressable>;
}

export function TrackRow({ track, onPress, current, playing, children }) {
  return <View style={[ui.row, { minHeight: 66, borderBottomColor: '#10202a12', borderBottomWidth: 1 }]}>
    <Pressable disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={(onPress ? 'Play ' : '') + track.title + ', ' + track.artist}
      onPress={onPress} style={({ pressed }) => [ui.flex, ui.row, { paddingVertical: 10 }, pressed && ui.pressed]}>
      <Image source={{ uri: covers[track.scene] }} style={{ width: 46, height: 46, borderRadius: 12 }} />
      <View style={ui.flex}>
        <Text numberOfLines={1} style={[ui.label, current && { color: accent }]}>{track.title}</Text>
        <Text numberOfLines={1} style={ui.detail}>{track.artist}</Text>
      </View>
    </Pressable>
    {current && <Icon name={playing ? 'pause' : 'play'} color={accent} size={18} />}
    {children}
  </View>;
}

export function Empty({ title, body }) {
  return <View style={[ui.center, { paddingVertical: 32, paddingHorizontal: 16 }]}>
    <Text style={ui.label}>{title}</Text>
    <Text style={[ui.detail, { textAlign: 'center', lineHeight: 20 }]}>{body}</Text>
  </View>;
}

export function NowPlaying({ model: m }) {
  const { track, compact, playing, status } = m;
  const playSize = compact ? 62 : 72;
  return <View style={[ui.flex, { backgroundColor: m.deep }]} accessibilityElementsHidden={!!m.sheet}
    importantForAccessibility={m.sheet ? 'no-hide-descendants' : 'auto'}>
    <View pointerEvents="none" style={playerStyles.art}>
      <Animated.Image source={{ uri: covers[track.scene] }} resizeMode="cover"
        style={[StyleSheet.absoluteFill, { transform: [{ scale: m.zoom }] }]} />
      <Image source={{ uri: shade }} resizeMode="stretch" style={[playerStyles.shade, { tintColor: m.deep }]} />
    </View>
    <ScrollView bounces={false} showsVerticalScrollIndicator={false}
      contentContainerStyle={[playerStyles.player, { paddingTop: m.insetTop, paddingBottom: m.insetBottom }]}>
      <View style={ui.spread}>
        <Button label="Open library" icon="library" onPress={() => m.open('library')} style={playerStyles.top} />
        <View style={[ui.center, ui.flex]}>
          <Text style={[ui.label, { fontSize: 14 }]}>Now Playing</Text>
          {!!m.sleepText && <Text style={playerStyles.timer}>{m.sleepText}</Text>}
        </View>
        <Button label={m.sleepText || 'Sleep timer'} icon="timer" onPress={() => m.open('sleep')}
          style={[playerStyles.top, !!m.sleepText && { backgroundColor: ink }]} color={m.sleepText ? 'white' : ink} />
      </View>
      <View style={{ flexGrow: 1, minHeight: 104 }} />
      <View style={[ui.row, { alignItems: 'flex-end', marginBottom: compact ? 12 : 18 }]}>
        <View style={ui.flex}>
          <Text numberOfLines={2} accessibilityRole="header" style={[playerStyles.title, { fontSize: m.titleSize }]}>{track.title}</Text>
          <Text style={[playerStyles.soft, { marginTop: 4, fontSize: 15 }]}>{track.artist}</Text>
        </View>
        <Button label={track.favorite ? 'Remove from favorites' : 'Add to favorites'} selected={track.favorite}
          icon={track.favorite ? 'liked' : 'heart'} color="white" onPress={() => m.favorite(track.id)}
          style={[playerStyles.glass, { borderRadius: 24 }, track.favorite && { backgroundColor: '#ffffff48' }]} />
      </View>
      <View accessible accessibilityRole="adjustable" accessibilityLabel="Seek" {...m.slider} style={playerStyles.wave}>
        {m.peaks.map((level, i) => <View key={i} pointerEvents="none"
          style={[playerStyles.bar, { height: Math.max(4, level * 44) }, i < m.progress * m.peaks.length && playerStyles.played]} />)}
      </View>
      <View style={[ui.spread, { marginTop: 7 }]}>
        <Text style={playerStyles.soft}>{m.elapsed}</Text>
        <Text style={playerStyles.soft}>{track.length}</Text>
      </View>
      <View style={[ui.spread, { marginTop: compact ? 12 : 18, marginBottom: compact ? 14 : 22 }]}>
        <Button label="Shuffle" selected={m.shuffle} icon="shuffle" color={m.shuffle ? 'white' : '#ffffffaa'} onPress={m.toggleShuffle}>
          {m.shuffle && <View style={playerStyles.dot} />}
        </Button>
        <Button label="Previous" icon="previous" size={30} color="white" onPress={m.previous} />
        <Button label={playing ? 'Pause' : status === 'loading' ? 'Preparing song' : 'Play'}
          disabled={status === 'loading'} style={[playerStyles.play, { width: playSize, height: playSize }]} onPress={m.toggle}>
          {status === 'loading' ? <ActivityIndicator color={ink} /> : <Icon name={playing ? 'pause' : 'play'} size={31} />}
        </Button>
        <Button label="Next" icon="next" size={30} color="white" onPress={m.next} />
        <Button label={'Repeat ' + m.repeat} icon="repeat" color={m.repeat === 'off' ? '#ffffffaa' : 'white'} onPress={m.cycleRepeat}>
          {m.repeat !== 'off' && <View style={playerStyles.dot} />}
          {m.repeat === 'one' && <Text style={playerStyles.one}>1</Text>}
        </Button>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={'Queue. Up next, ' + m.nextTitle}
        onPress={() => m.open('queue')} style={({ pressed }) => [ui.row, playerStyles.glass, playerStyles.queue, pressed && ui.pressed]}>
        <Icon name="queue" color="white" />
        <View style={ui.flex}>
          <Text style={playerStyles.soft}>Up next</Text>
          <Text numberOfLines={1} style={playerStyles.next}>{m.nextTitle}</Text>
        </View>
        <Icon name="more" color="white" />
      </Pressable>
    </ScrollView>
  </View>;
}

const playerStyles = StyleSheet.create({
  art: { position: 'absolute', left: 0, right: 0, top: 0, height: '70%', overflow: 'hidden' },
  shade: { position: 'absolute', width: '100%', height: '57.15%', bottom: 0 },
  player: { flexGrow: 1, paddingHorizontal: 22, alignSelf: 'center', width: '100%', maxWidth: 530 },
  top: { backgroundColor: '#ffffff91', borderColor: '#ffffff99', borderWidth: 1, borderRadius: 24 },
  timer: { color: '#344954', fontSize: 12, marginTop: 3, fontVariant: ['tabular-nums'] },
  title: { color: 'white', fontWeight: '600', letterSpacing: -1 },
  soft: { color: '#ffffffbd', fontSize: 12, fontVariant: ['tabular-nums'] },
  glass: { backgroundColor: '#ffffff21', borderColor: '#ffffff30', borderWidth: 1 },
  wave: { flexDirection: 'row', alignItems: 'center', height: 46, gap: 2 },
  bar: { flex: 1, borderRadius: 3, backgroundColor: '#ffffff68' },
  played: { backgroundColor: 'white' },
  play: { borderRadius: 40, backgroundColor: 'white', boxShadow: '0px 12px 30px #00000040, 0px 0px 0px 8px #ffffff14' },
  dot: { position: 'absolute', bottom: 2, backgroundColor: 'white', width: 4, height: 4, borderRadius: 2 },
  one: { position: 'absolute', top: 5, right: 3, color: ink, fontWeight: '700', fontSize: 10, backgroundColor: 'white',
    borderRadius: 7, width: 14, lineHeight: 14, overflow: 'hidden', textAlign: 'center' },
  queue: { paddingVertical: 12, paddingHorizontal: 16, borderRadius: 20, gap: 14 },
  next: { fontWeight: '600', fontSize: 14, marginTop: 2, color: 'white' },
});

function Chip({ label, active, onPress }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress}
    style={({ pressed }) => [styles.chip, active && styles.active, pressed && ui.pressed]}>
    <Text style={[styles.chipText, active && { color: 'white' }]}>{label}</Text>
  </Pressable>;
}

export function Library({ model: m }) {
  return <BottomSheetScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}>
    <View style={[ui.row, styles.search]}>
      <Icon name="search" color={muted} size={19} />
      <TextInput accessibilityLabel="Search songs and artists" placeholder="Search songs and artists"
        placeholderTextColor={muted} autoCorrect={false} value={m.query} onChangeText={m.setQuery}
        returnKeyType="search" style={{ flex: 1, minHeight: 44, color: ink, fontSize: 15 }} />
      {!!m.query && <Button icon="close" label="Clear search" size={18} onPress={() => m.setQuery('')} />}
    </View>
    <View style={styles.chips}>
      {m.tabs.map(tab => <Chip key={tab.id} label={tab.label} active={tab.id === m.tab} onPress={() => m.setTab(tab.id)} />)}
    </View>
    {m.items.map(t => <View key={t.id}>
      <TrackRow track={t} onPress={() => m.activate(t.id)} current={t.id === m.track.id} playing={m.playing}>
        <Text style={ui.detail}>{t.length}</Text>
        <Button label={'Options for ' + t.title} icon="more" onPress={() => m.toggleMenu(t.id)} selected={m.menu === t.id} />
      </TrackRow>
      {m.menu === t.id && <View style={styles.chips}>
        <Chip label="Play next" onPress={() => m.enqueue(t.id, true)} />
        <Chip label="Add to queue" onPress={() => m.enqueue(t.id, false)} />
        <Chip label={t.favorite ? 'Favorited' : 'Favorite'} active={t.favorite} onPress={() => m.favorite(t.id)} />
      </View>}
    </View>)}
    {!m.items.length && <Empty {...m.empty} />}
  </BottomSheetScrollView>;
}

export function Queue({ model: m }) {
  return <BottomSheetScrollView showsVerticalScrollIndicator={false}>
    <Text style={styles.section}>Now playing</Text>
    <TrackRow track={m.track} current playing={m.playing} />
    {m.queued.length > 0 && <>
      <View style={ui.spread}>
        <Text style={styles.section}>Next in queue</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Clear queued songs" onPress={m.clear}
          style={[ui.center, { minHeight: 44, minWidth: 54 }]}>
          <Text style={{ color: accent, fontWeight: '600' }}>Clear{m.queued.length > 1 ? ' ' + m.queued.length : ''}</Text>
        </Pressable>
      </View>
      {m.queued.map(entry => <TrackRow key={entry.position} track={entry.track} onPress={() => m.jump(entry)}>
        <Button label={'Remove ' + entry.track.title + ' from queue'} icon="remove" onPress={() => m.remove(entry.position)} />
      </TrackRow>)}
    </>}
    <Text style={styles.section}>{m.repeat === 'all' ? 'Then, on repeat' : 'Then'}</Text>
    {m.remaining.map(entry => <TrackRow key={entry.position} track={entry.track} onPress={() => m.jump(entry)}>
      <Text style={ui.detail}>{entry.track.length}</Text>
    </TrackRow>)}
    {!m.remaining.length && <Empty title="End of queue" body="In Library, tap ••• and choose Play next." />}
  </BottomSheetScrollView>;
}

export function SleepTimer({ model: m }) {
  return <BottomSheetScrollView style={{ flexGrow: 0 }} showsVerticalScrollIndicator={false}>
    <Text style={styles.note}>{m.sleepText || 'Music fades out gently, then stops.'}</Text>
    {m.options.map(option => <Pressable key={option.id} accessibilityRole="radio"
      accessibilityState={{ checked: m.selected === option.id }} onPress={() => m.choose(option)}
      style={({ pressed }) => [ui.spread, styles.option, pressed && ui.pressed]}>
      <Text style={[ui.label, { color: m.selected === option.id ? accent : ink }]}>{option.label}</Text>
      {m.selected === option.id && <Icon name="check" color={accent} />}
    </Pressable>)}
  </BottomSheetScrollView>;
}

const labels = { sleep: 'Sleep timer', queue: 'Queue', library: 'Library' };
const screens = { sleep: SleepTimer, queue: Queue, library: Library };

export function Notice({ model: m, top = m.insetTop + 49 }) {
  return m.notice ? <View pointerEvents="none" style={[styles.toast, { top }]}>
    <Text style={{ color: 'white', textAlign: 'center' }} accessibilityLiveRegion="polite">{m.notice}</Text>
  </View> : null;
}

// Native sheet: SwiftUI on iOS, Material 3 on Android. It owns the handle, drag, backdrop and keyboard.
export function Sheet({ model: m }) {
  const sheet = useRef(null);
  const Content = screens[m.sheet];
  if (!Content) return null;
  const fits = m.sheet === 'sleep';
  return <BottomSheet key={m.sheet} ref={sheet} snapPoints={fits ? undefined : ['78%']} enablePanDownToClose
    onClose={m.close} backgroundStyle={styles.paperColor}>
    <BottomSheetView style={[styles.paper, !fits && ui.flex, { paddingBottom: Math.max(22, m.insetBottom) }]}>
      <View style={[ui.row, { marginBottom: 10 }]}>
        <Text accessibilityRole="header" style={styles.title}>{labels[m.sheet]}</Text>
        {m.sheet === 'library' && <Button label="Add music from your device" icon={m.busy ? undefined : 'plus'}
          color="white" disabled={m.busy} style={[ui.round, styles.active]} onPress={m.addSongs}>
          {m.busy && <ActivityIndicator color="white" />}
        </Button>}
        <Button label={'Close ' + labels[m.sheet]} icon="close" style={ui.round} onPress={() => sheet.current?.close()} />
      </View>
      <Content model={m} />
      <Notice model={m} top={8} />
    </BottomSheetView>
  </BottomSheet>;
}

const styles = StyleSheet.create({
  paper: { width: '100%', maxWidth: 530, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 4 },
  paperColor: { backgroundColor: '#f2f6f8' },
  title: { flex: 1, fontSize: 24, fontWeight: '700', letterSpacing: -0.5, color: ink },
  search: { backgroundColor: '#ffffffdd', paddingLeft: 13, paddingRight: 6, borderRadius: 15 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingVertical: 10 },
  chip: { paddingHorizontal: 11, minHeight: 44, justifyContent: 'center', borderRadius: 22, backgroundColor: '#ffffffd9' },
  chipText: { color: ink, fontWeight: '600', fontSize: 13 },
  active: { backgroundColor: ink },
  section: { color: muted, fontSize: 13, fontWeight: '600', marginTop: 16, marginBottom: 7 },
  note: { color: muted, fontSize: 14, marginBottom: 10, fontVariant: ['tabular-nums'] },
  option: { minHeight: 50, borderBottomWidth: 1, borderColor: '#10202a14' },
  toast: { position: 'absolute', alignSelf: 'center', maxWidth: '88%', borderRadius: 24, backgroundColor: '#10202af0',
    paddingHorizontal: 16, paddingVertical: 10 },
});
