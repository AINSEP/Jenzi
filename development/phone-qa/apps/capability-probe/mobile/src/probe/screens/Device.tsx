import * as Battery from 'expo-battery';
import * as Clipboard from 'expo-clipboard';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as LocalAuthentication from 'expo-local-authentication';
import { Accelerometer } from 'expo-sensors';
import * as Speech from 'expo-speech';
import { Checked } from '../kit';

export default function DeviceScreen() {
  return <Checked run={async () => {
    await Clipboard.setStringAsync('probe');
    const parts = [
      `device ${Device.modelName}`,
      `battery ${(await Battery.getBatteryLevelAsync()).toFixed(2)}`,
      `clipboard ${await Clipboard.getStringAsync()}`,
      `sha256 ${(await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, 'probe')).slice(0, 8)}`,
      `biometric hw ${await LocalAuthentication.hasHardwareAsync()}`,
      `accelerometer ${await Accelerometer.isAvailableAsync()}`,
    ];
    Speech.speak('probe');
    return parts.join('; ');
  }} />;
}
