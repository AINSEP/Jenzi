import { Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { Checked } from '../kit';

export default function Symbols() {
  return (
    <Checked run={() => 'SymbolView rendered'}>
      <View style={{ flexDirection: 'row', gap: 16 }}>
        <SymbolView name="heart.fill" tintColor="#e0245e" size={48} fallback={<Text>no SF Symbols here</Text>} />
        <SymbolView name="sparkles" type="multicolor" size={48} fallback={<Text>-</Text>} />
        <SymbolView name="cloud.sun.rain.fill" type="hierarchical" size={48} fallback={<Text>-</Text>} />
      </View>
    </Checked>
  );
}
