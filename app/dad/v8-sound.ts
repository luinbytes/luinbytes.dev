const RECORDING_URL = "/dad/s63-rev.mp3";
const DURATION = 6.2;

export function createRevPlayer() {
  let context: AudioContext | null = null;
  let recording: Promise<AudioBuffer> | null = null;
  let pending: Promise<[void, AudioBuffer]> | null = null;
  let source: AudioBufferSourceNode | null = null;

  /** Call directly from a click or tap handler to unlock audio on iOS Safari. */
  function play(): boolean {
    if (!context) {
      const audioWindow: typeof window & { webkitAudioContext?: typeof AudioContext } = window;
      const Context = audioWindow.AudioContext ?? audioWindow.webkitAudioContext;
      if (!Context) return false;
      context = new Context();
    }
    const audio = context;
    const resumed = audio.resume();
    source?.stop();
    source = null;

    recording ??= fetch(RECORDING_URL)
      .then((response) => {
        if (!response.ok) throw new Error(`Engine recording returned HTTP ${response.status}`);
        return response.arrayBuffer();
      })
      .then((bytes) => audio.decodeAudioData(bytes))
      .catch((error: unknown) => {
        if (context === audio) recording = null;
        throw error;
      });

    const request = Promise.all([resumed, recording]);
    pending = request;
    void request.then(([, buffer]) => {
      if (pending !== request) return;
      const next = audio.createBufferSource();
      next.buffer = buffer;
      next.connect(audio.destination);
      next.start();
      source = next;
    }).catch(() => {});
    return true;
  }

  function close() {
    pending = null;
    source?.stop();
    source = null;
    recording = null;
    void context?.close().catch(() => {});
    context = null;
  }

  return { play, close, duration: DURATION };
}
