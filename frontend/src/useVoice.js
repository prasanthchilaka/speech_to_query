import { useCallback, useEffect, useRef, useState } from 'react';
import { startRecording, toWav16k } from './audio.js';
import { transcribeAudio } from './api.js';

// state: 'idle' | 'listening' | 'transcribing'
export function useVoice({ language, translate, onText }) {
  const supported = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  const [state, setState] = useState('idle');
  const [error, setError] = useState(null);
  const [lastMs, setLastMs] = useState(null);
  const recRef = useRef(null);
  const opts = useRef({ language, translate, onText });

  useEffect(() => { opts.current = { language, translate, onText }; }, [language, translate, onText]);
  useEffect(() => () => { recRef.current?.cancel(); }, []);

  const finish = useCallback(async () => {
    const rec = recRef.current;
    if (!rec) return;
    recRef.current = null;
    const out = await rec.stop();
    if (!out.heard || out.ms < 600) {
      setState('idle');
      setError('No speech detected. Tap the mic and try again.');
      return;
    }
    setState('transcribing');
    try {
      const wav = await toWav16k(out.blob);
      const res = await transcribeAudio(wav, { language: opts.current.language, translate: opts.current.translate });
      const text = (res.text || '').trim();
      setLastMs(res.ms ?? null);
      if (text) opts.current.onText(text, res);
      else setError('I could not make out any words. Try again.');
    } catch (e) {
      setError(e.message);
    } finally {
      setState('idle');
    }
  }, []);

  const start = useCallback(async () => {
    if (recRef.current) return;
    setError(null);
    try {
      recRef.current = await startRecording({ onAutoStop: () => finish() });
      setState('listening');
    } catch (e) {
      setError(e?.name === 'NotAllowedError' ? 'Microphone permission was denied.' : (e?.message || 'Cannot open the microphone.'));
      setState('idle');
    }
  }, [finish]);

  const stop = useCallback(() => finish(), [finish]);
  const cancel = useCallback(async () => { const r = recRef.current; recRef.current = null; await r?.cancel(); setState('idle'); }, []);

  return { supported, state, error, lastMs, start, stop, cancel, clearError: () => setError(null) };
}
