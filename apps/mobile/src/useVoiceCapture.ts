import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { useCallback, useRef, useState } from 'react';

/**
 * Dictation with iOS's speech recognizer. It uses on-device recognition when the phone supports
 * it, so voice capture works in airplane mode, and falls back to Apple's servers otherwise.
 * The transcript is handed back as it forms, so it can fill the text box for you to check.
 */
export function useVoiceCapture(onTranscript: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // Results can still arrive after the text has been used. This says whether we want them.
  const wanted = useRef(false);

  useSpeechRecognitionEvent('start', () => setListening(true));
  useSpeechRecognitionEvent('end', () => setListening(false));
  useSpeechRecognitionEvent('result', (event) => {
    const transcript = event.results[0]?.transcript;
    if (transcript && wanted.current) onTranscript(transcript);
  });
  useSpeechRecognitionEvent('error', (event) => {
    setListening(false);
    // "no-speech" and "aborted" are just you not saying anything, or stopping it. Not a problem.
    if (event.error !== 'no-speech' && event.error !== 'aborted') {
      setProblem(event.message || event.error);
    }
  });

  const start = useCallback(async () => {
    setProblem(null);
    const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!permission.granted) {
      setProblem('Allow the microphone and speech recognition in Settings to use voice.');
      return;
    }
    wanted.current = true;
    ExpoSpeechRecognitionModule.start({
      lang: 'en-US',
      interimResults: true,
      continuous: false,
      requiresOnDeviceRecognition: ExpoSpeechRecognitionModule.supportsOnDeviceRecognition(),
    });
  }, []);

  const stop = useCallback(() => ExpoSpeechRecognitionModule.stop(), []);

  /** Stop and throw away anything still on its way. */
  const cancel = useCallback(() => {
    wanted.current = false;
    ExpoSpeechRecognitionModule.abort();
  }, []);

  return { listening, problem, start, stop, cancel };
}
