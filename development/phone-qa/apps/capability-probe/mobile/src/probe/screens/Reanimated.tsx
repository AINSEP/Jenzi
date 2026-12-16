import { useEffect } from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { Checked } from '../kit';

export default function Reanimated() {
  const turn = useSharedValue(0);
  useEffect(() => { turn.value = withRepeat(withTiming(360, { duration: 1500 }), -1); }, [turn]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }));
  return (
    <Checked run={() => 'worklet animation running'}>
      <Animated.View style={[{ width: 120, height: 120, borderRadius: 24, backgroundColor: '#a347ff', alignSelf: 'center' }, style]} />
    </Checked>
  );
}
