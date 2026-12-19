import { useState } from 'react';
import { View } from 'react-native';
import { Image } from 'expo-image';
import { Status } from '../kit';

export default function ImageScreen() {
  const [result, setResult] = useState<Parameters<typeof Status>[0]['result']>({ state: 'running' });
  return (
    <View>
      <Status result={result} />
      <Image source={{ uri: 'https://picsum.photos/seed/jenzi-probe/800/500' }} style={{ height: 240, margin: 16, borderRadius: 16 }} contentFit="cover" transition={300}
        onLoad={(event) => setResult({ state: 'ok', detail: `remote image ${event.source.width}x${event.source.height}` })}
        onError={(event) => setResult({ state: 'failed', detail: event.error })} />
    </View>
  );
}
