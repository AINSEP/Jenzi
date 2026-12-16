import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { getDocumentAsync } from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { titleFromFile } from '../../../../../core/stillwave/logic/catalog';
import { renderTrack } from './synth';

const cache = new Map();
const settingsFile = () => new File(Paths.document, 'stillwave-prefs.json');

export async function readSettings() {
  const file = settingsFile();
  return file.exists ? JSON.parse(await file.text()) : {};
}

export async function writeSettings(data) {
  const file = settingsFile();
  if (!file.exists) file.create();
  await file.write(JSON.stringify(data));
}

export async function pickSongs() {
  const result = await getDocumentAsync({ type: 'audio/*', multiple: true, copyToCacheDirectory: true });
  if (result.canceled) return [];
  const stamp = Date.now();
  return result.assets.map(({ name, uri }, i) => ({
    id: 'import-' + stamp + '-' + i, title: titleFromFile(name), artist: 'On this device',
    scene: 'import', imported: true, uri, duration: 0,
  }));
}

async function source(track, cancelled) {
  if (track.uri) return { uri: track.uri };
  const file = new File(Paths.cache, 'stillwave-v1-' + track.id + '.wav');
  if (cache.has(file.uri) && file.exists) return { uri: file.uri, peaks: cache.get(file.uri) };
  const { bytes, peaks } = await renderTrack(track, cancelled);
  if (cancelled()) throw new Error('Track changed');
  if (!file.exists) file.create();
  await file.write(bytes);
  cache.set(file.uri, peaks);
  return { uri: file.uri, peaks };
}

export async function prepare(track, cancelled, update) {
  await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false,
    shouldPlayInBackground: false, interruptionMode: 'doNotMix', shouldRouteThroughEarpiece: false });
  const { uri, peaks } = await source(track, cancelled);
  if (cancelled()) return;
  const player = createAudioPlayer({ uri }, { updateInterval: 200 });
  const subscription = player.addListener('playbackStatusUpdate', update);
  return {
    peaks,
    play: () => player.play(),
    pause: () => player.pause(),
    seek: seconds => player.seekTo(seconds),
    volume: value => { player.volume = value; },
    release() {
      subscription.remove();
      player.pause();
      player.release();
    },
  };
}
