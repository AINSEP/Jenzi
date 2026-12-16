import * as Location from 'expo-location';
import { Checked } from '../kit';

export default function LocationScreen() {
  return <Checked run={async () => {
    const permission = await Location.getForegroundPermissionsAsync();
    const services = await Location.hasServicesEnabledAsync();
    return `foreground permission ${permission.status}; services ${services ? 'on' : 'off'}`;
  }} />;
}
