import { Animated, Image, StyleSheet, View } from 'react-native';
import shade from '../assets/shade';
import { covers, type Model } from './tokens';

export default function Art({ model: m }: { model: Model }) {
  return <View pointerEvents="none" style={styles.art}>
    <Animated.Image source={{ uri: covers[m.track.scene] }} resizeMode="cover"
      style={[StyleSheet.absoluteFill, { transform: [{ scale: m.zoom }] }]} />
    <Image source={{ uri: shade }} resizeMode="stretch" style={[styles.shade, { tintColor: m.deep }]} />
  </View>;
}

const styles = StyleSheet.create({
  art: { position: 'absolute', left: 0, right: 0, top: 0, height: '70%', overflow: 'hidden' },
  shade: { position: 'absolute', width: '100%', height: '57.15%', bottom: 0 },
});
