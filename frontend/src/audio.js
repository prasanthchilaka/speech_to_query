// Microphone recording + conversion to 16 kHz mono WAV (what Whisper wants).
// Smaller upload, no decoding work on the server, faster + more reliable results.

const SPEECH_LEVEL = 0.025;   // RMS level that counts as "someone is talking"
const SILENCE_MS = 1400;      // stop this long after you stop talking
const NO_SPEECH_MS = 8000;    // give up if nothing is said
const MAX_MS = 30000;         // hard limit

export async function startRecording({ onAutoStop }) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']
    .find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
  let rec;
  try {
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop()); // don't leave the mic switched on
    throw e;
  }
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {}); // Chrome autoplay policy
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);

  const startedAt = performance.now();
  let heard = false;
  let lastVoice = startedAt;

  const timer = setInterval(() => {
    analyser.getByteTimeDomainData(samples);
    let sum = 0;
    for (const v of samples) { const x = (v - 128) / 128; sum += x * x; }
    const rms = Math.sqrt(sum / samples.length);
    const now = performance.now();
    if (rms > SPEECH_LEVEL) { heard = true; lastVoice = now; }
    if (heard && now - lastVoice > SILENCE_MS) onAutoStop('silence');
    else if (!heard && now - startedAt > NO_SPEECH_MS) onAutoStop('nospeech');
    else if (now - startedAt > MAX_MS) onAutoStop('max');
  }, 100);

  const stopped = new Promise((resolve) => { rec.onstop = resolve; });
  rec.start(250);

  async function release() {
    clearInterval(timer);
    if (rec.state !== 'inactive') rec.stop();
    await stopped;
    stream.getTracks().forEach((t) => t.stop());
    ctx.close().catch(() => {});
  }

  return {
    async stop() {
      await release();
      return { blob: new Blob(chunks, { type: rec.mimeType || 'audio/webm' }), heard, ms: performance.now() - startedAt };
    },
    async cancel() { await release(); },
  };
}

export async function toWav16k(blob) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    ctx.close().catch(() => {});
    const rate = 16000;
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    const rendered = await offline.startRendering();
    return encodeWav(rendered.getChannelData(0), rate);
  } catch {
    return blob; // the server can still decode the original recording
  }
}

function encodeWav(float32, rate) {
  const buffer = new ArrayBuffer(44 + float32.length * 2);
  const v = new DataView(buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + float32.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, float32.length * 2, true);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}
