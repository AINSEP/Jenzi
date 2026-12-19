import { Canvas, Circle, LinearGradient, Rect, vec } from '@shopify/react-native-skia';
import { Checked } from '../probe/kit';
export default function Skia() {
  return (
    <Checked run={() => 'Skia canvas rendered'}>
      <Canvas style={{ width: 300, height: 240, alignSelf: 'center' }}>
        <Rect x={0} y={0} width={300} height={240}><LinearGradient start={vec(0, 0)} end={vec(300, 240)} colors={['#ff3d77', '#2f7bff']} /></Rect>
        <Circle cx={150} cy={120} r={70} color="#ffef00" />
      </Canvas>
    </Checked>
  );
}
