import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { Checked } from '../kit';

/** A two-second 440 Hz tone as an 8 kHz, 8-bit mono WAV, written with expo-file-system so no asset file is needed. */
function tone(): Uint8Array {
  const rate = 8000, samples = rate * 2, bytes = new Uint8Array(44 + samples), view = new DataView(bytes.buffer);
  const ascii = (at: number, text: string) => { for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i); };
  ascii(0, 'RIFF'); view.setUint32(4, 36 + samples, true); ascii(8, 'WAVEfmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate, true);
  view.setUint16(32, 1, true); view.setUint16(34, 8, true); ascii(36, 'data'); view.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) bytes[44 + i] = 128 + Math.round(90 * Math.sin((2 * Math.PI * 440 * i) / rate));
  return bytes;
}
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
let player: AudioPlayer | undefined;

export default function AudioScreen() {
  const [state, setState] = useState('idle');
  return (
    <Checked run={async () => {
      const file = new File(Paths.cache, 'probe-tone.wav');
      if (file.exists) file.delete();
      file.create();
      await file.write(tone());
      player?.remove();
      player = createAudioPlayer({ uri: file.uri });
      player.play();
      await wait(1200);
      const played = player.currentTime;
      player.pause();
      await wait(400);
      const paused = player.playing;
      if (!(played > 0.2)) throw new Error(`play() did not advance: currentTime=${played}`);
      if (paused) throw new Error('pause() left the player playing');
      return `play advanced to ${played.toFixed(2)}s, pause stopped it`;
    }}>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Pressable accessibilityRole="button" onPress={() => { player?.play(); setState('playing'); }} style={{ padding: 12, backgroundColor: '#ddd', borderRadius: 8 }}><Text>Play</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={() => { player?.pause(); setState('paused'); }} style={{ padding: 12, backgroundColor: '#ddd', borderRadius: 8 }}><Text>Pause</Text></Pressable>
        <Text>{state}</Text>
      </View>
    </Checked>
  );
}
