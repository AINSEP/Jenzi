import { MeshGradientView } from 'expo-mesh-gradient';
import { Checked } from '../kit';

export default function MeshGradient() {
  return (
    <Checked run={() => 'MeshGradientView rendered'}>
      <MeshGradientView style={{ height: 320, borderRadius: 24 }} columns={3} rows={3}
        colors={['red', 'purple', 'indigo', 'orange', 'white', 'blue', 'yellow', 'green', 'mint']}
        points={[[0, 0], [0.5, 0], [1, 0], [0, 0.5], [0.5, 0.5], [1, 0.5], [0, 1], [0.5, 1], [1, 1]]} />
    </Checked>
  );
}
