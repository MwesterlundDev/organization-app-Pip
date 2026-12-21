import { useCallback, useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useVoiceCapture } from '../useVoiceCapture';

/** Text box and mic, always under the face, so capturing never means leaving it. */
export function CaptureBar({
  onCapture,
}: {
  onCapture: (text: string, source: 'text' | 'voice') => void;
}) {
  const [text, setText] = useState('');
  const [fromVoice, setFromVoice] = useState(false);
  const input = useRef<ComponentRef<typeof TextInput>>(null);

  const voice = useVoiceCapture((transcript) => {
    setText(transcript);
    setFromVoice(true);
  });
  const { cancel: cancelVoice } = voice;

  const add = useCallback(() => {
    if (!text.trim()) return;
    onCapture(text, fromVoice ? 'voice' : 'text');
    // Stop dictation and ignore anything still on its way, or it refills the box.
    cancelVoice();
    input.current?.clear();
    setText('');
    setFromVoice(false);
  }, [text, fromVoice, cancelVoice, onCapture]);

  return (
    <View>
      <View style={styles.row}>
        <TextInput
          ref={input}
          style={styles.input}
          placeholder="What's on your mind?"
          placeholderTextColor="#9ca3af"
          value={text}
          onChangeText={setText}
          onSubmitEditing={add}
          returnKeyType="done"
        />
        <Pressable
          style={[styles.mic, voice.listening && styles.micOn]}
          onPress={voice.listening ? voice.stop : voice.start}
          accessibilityLabel={voice.listening ? 'Stop listening' : 'Say a task'}
        >
          <Text style={styles.micText}>{voice.listening ? '■' : '🎤'}</Text>
        </Pressable>
        <Pressable style={styles.add} onPress={add} accessibilityLabel="Add task">
          <Text style={styles.addText}>Add</Text>
        </Pressable>
      </View>
      {voice.problem && <Text style={styles.problem}>{voice.problem}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, paddingVertical: 8 },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 12,
    fontSize: 17,
  },
  add: {
    backgroundColor: '#111827',
    borderRadius: 12,
    paddingHorizontal: 18,
    justifyContent: 'center',
  },
  addText: { color: '#fff', fontWeight: '600' },
  mic: {
    backgroundColor: '#e5e7eb',
    borderRadius: 12,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  micOn: { backgroundColor: '#fde68a' },
  micText: { fontSize: 16 },
  problem: { color: '#b45309', marginBottom: 8 },
});
