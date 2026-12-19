import { Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { Status } from '../kit';

const rows = Array.from({ length: 500 }, (_, index) => `Row ${index + 1}`);
export default function FlashListScreen() {
  return (
    <View style={{ flex: 1 }}>
      <Status result={{ state: 'ok', detail: `FlashList with ${rows.length} rows` }} />
      <FlashList testID="probe-flash-list" data={rows} renderItem={({ item }) => <Text style={{ padding: 14, fontSize: 16 }}>{item}</Text>} />
    </View>
  );
}
