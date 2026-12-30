import { useEffect, useRef, useState } from 'react';

/** Records the microphone. `onDone` gets the finished recording; `onBlocked` is called when the browser gives no access. */
export function useRecorder(onDone: (recording: Blob) => void, onBlocked: () => void) {
  const recorder = useRef<MediaRecorder | null>(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(
    () => () => {
      const rec = recorder.current;
      if (!rec) return;
      rec.onstop = null; // the page is gone, so nobody waits for the recording
      rec.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );
  useEffect(() => {
    if (!recording) return;
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [recording]);

  const start = async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      onBlocked();
      return;
    }
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      setRecording(false);
      done.current(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }));
    };
    recorder.current = rec;
    setSeconds(0);
    rec.start();
    setRecording(true);
  };

  return { recording, seconds, start, stop: () => recorder.current?.stop() };
}

export const MIC_BLOCKED = 'The browser could not use the microphone. Allow it in the address bar, or upload a file instead.';
