import MapView from 'react-native-maps';
import { Checked } from '../probe/kit';
export default function RNMaps() {
  return (
    <Checked run={() => 'react-native-maps MapView rendered'}>
      <MapView style={{ height: 420 }} initialRegion={{ latitude: 37.7749, longitude: -122.4194, latitudeDelta: 0.1, longitudeDelta: 0.1 }} />
    </Checked>
  );
}
