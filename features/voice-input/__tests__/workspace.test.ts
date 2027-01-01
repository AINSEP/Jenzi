import { afterEach, expect, test, vi } from 'vitest';
import { browserSpeechSource } from '../src/react/browser-speech';
import { speechFailures } from '../src/index';

class Recorder {
  state = 'inactive';
  ondataavailable?: (event: { data: Blob }) => void;
  onstop?: () => void;
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['fixture'], { type: 'audio/webm' }) });
    this.onstop?.();
  }
}

function microphone(text: string) {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] };
  const getUserMedia = vi.fn(async () => stream);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('MediaRecorder', Recorder);
  vi.stubGlobal('OfflineAudioContext', class {
    async decodeAudioData() {
      return { numberOfChannels: 2, length: 2, getChannelData: (index: number) => index ? [0, 1] : [1, -1] };
    }
  });
  const service = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ text }));
  vi.stubGlobal('fetch', service);
  const report = vi.fn();
  const capture = browserSpeechSource(report).createCapture();
  return { capture, service, report, stop, getUserMedia, stream };
}

afterEach(() => vi.unstubAllGlobals());

test.each(['draft notes', ''])('release sends one mono recording to the scripted recognizer (%s)', async text => {
  const { capture, service, report, stop } = microphone(text);
  await capture.start();
  expect(await capture.stopAndTranscribe()).toMatchObject({ text });
  expect(stop).toHaveBeenCalledOnce();
  expect(service).toHaveBeenCalledOnce();
  expect(JSON.parse(String(service.mock.calls[0][1].body))).toEqual({
    action: 'transcribe', pcm: Buffer.from(new Float32Array([0.5, 0]).buffer).toString('base64'),
  });
  expect(report.mock.calls).toEqual(text ? [] : [[speechFailures['no-speech']]]);
});

test('release before the microphone opens explains the missed hold and discards the late stream', async () => {
  const { capture, getUserMedia, stream, stop, service, report } = microphone('late');
  const opening = Promise.withResolvers<typeof stream>();
  getUserMedia.mockReturnValueOnce(opening.promise);
  const started = capture.start();
  await capture.cancel();
  opening.resolve(stream);
  await started;
  expect(report).toHaveBeenCalledWith(speechFailures['released-early']);
  expect(stop).toHaveBeenCalledOnce();
  expect(service).not.toHaveBeenCalled();
});
