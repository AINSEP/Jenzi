import Svg, { Circle, Rect } from 'react-native-svg';
import { Checked } from '../kit';

export default function SvgScreen() {
  return (
    <Checked run={() => 'react-native-svg rendered'}>
      <Svg width={240} height={160}><Rect x={10} y={10} width={220} height={140} rx={20} fill="#2f7bff" /><Circle cx={120} cy={80} r={50} fill="#ffb020" /></Svg>
    </Checked>
  );
}
