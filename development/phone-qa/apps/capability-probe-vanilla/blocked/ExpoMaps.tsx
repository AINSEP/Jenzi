import { Platform } from 'react-native';
import { AppleMaps, GoogleMaps } from 'expo-maps';
import { Checked } from '../probe/kit';
const camera = { coordinates: { latitude: 37.7749, longitude: -122.4194 }, zoom: 12 };
export default function ExpoMaps() {
  return (
    <Checked run={() => `expo-maps ${Platform.OS === 'ios' ? 'AppleMaps' : 'GoogleMaps'}.View rendered`}>
      {Platform.OS === 'ios'
        ? <AppleMaps.View style={{ height: 420 }} cameraPosition={camera} />
        : <GoogleMaps.View style={{ height: 420 }} cameraPosition={camera} />}
    </Checked>
  );
}
