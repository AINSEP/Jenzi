import { Platform, View } from 'react-native';
import { Button, Host } from '@expo/ui/jetpack-compose';
import { Status, useCheck } from '../kit';

export default function Compose() {
  const result = useCheck(() => {
    if (Platform.OS !== 'android') throw new Error('@expo/ui/jetpack-compose renders only on Android');
    return 'Jetpack Compose Host rendered';
  });
  return (
    <View>
      <Status result={result} />
      {Platform.OS === 'android' ? <Host matchContents><Button onPress={() => {}}>Compose button</Button></Host> : null}
    </View>
  );
}
