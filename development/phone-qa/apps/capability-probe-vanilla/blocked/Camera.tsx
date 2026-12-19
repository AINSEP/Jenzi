import { CameraView, Camera } from 'expo-camera';
import { Checked } from '../probe/kit';
export default function CameraScreen() {
  return (
    <Checked run={async () => `camera permission ${(await Camera.getCameraPermissionsAsync()).status}; available ${await Camera.isAvailableAsync?.()}`}>
      <CameraView style={{ height: 320, borderRadius: 16, overflow: 'hidden' }} facing="back" />
    </Checked>
  );
}
