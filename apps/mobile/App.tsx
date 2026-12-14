import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { displayTitle, type Task } from '@pip/core';
import { isSignedIn, signIn, signedInEmail, subscribeToAuth } from './src/auth';
import { isConfigured } from './src/config';
import { store } from './src/db';
import { controller, getStatus, startSync, subscribeToStatus } from './src/sync';
import { useVoiceCapture } from './src/useVoiceCapture';

export default function App() {
  const status = useSyncExternalStore(subscribeToStatus, getStatus);
  const signedIn = useSyncExternalStore(subscribeToAuth, isSignedIn);
  const [text, setText] = useState('');
  const [fromVoice, setFromVoice] = useState(false);
  const [tasks, setTasks] = useState<Task[]>(() => store.listTasks());

  useEffect(startSync, []);
  // Refresh the list whenever sync finishes, since a sync can bring in tasks from other devices.
  useEffect(() => setTasks(store.listTasks()), [status]);

  const voice = useVoiceCapture((transcript) => {
    setText(transcript);
    setFromVoice(true);
  });

  const add = useCallback(() => {
    if (!text.trim()) return;
    store.capture(text, fromVoice ? 'voice' : 'text');
    setText('');
    setFromVoice(false);
    setTasks(store.listTasks());
    controller.notifyWrite();
  }, [text, fromVoice]);

  const onSignIn = useCallback(async () => {
    try {
      await signIn();
    } catch (error) {
      Alert.alert('Could not sign in', error instanceof Error ? error.message : String(error));
    }
  }, []);

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView
        style={styles.screen}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Text style={styles.title}>Pip</Text>
        <Text style={styles.status}>{statusLine(status, signedIn)}</Text>

        {isConfigured && !signedIn && (
          <Pressable style={styles.banner} onPress={onSignIn}>
            <Text style={styles.bannerText}>Sign in with Google to sync</Text>
          </Pressable>
        )}
        {!isConfigured && (
          <Text style={styles.warning}>
            Not configured for syncing. Copy .env.example to .env and rebuild.
          </Text>
        )}

        <FlatList
          style={styles.list}
          data={tasks}
          keyExtractor={(task) => task.taskId}
          ListEmptyComponent={<Text style={styles.empty}>Nothing yet. Add the first thing.</Text>}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <Text style={styles.rowText}>{displayTitle(item)}</Text>
            </View>
          )}
        />

        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            placeholder="What's on your mind?"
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
            <Text style={styles.buttonText}>{voice.listening ? '■' : '🎤'}</Text>
          </Pressable>
          <Pressable style={styles.button} onPress={add}>
            <Text style={styles.buttonText}>Add</Text>
          </Pressable>
        </View>
        {voice.problem && <Text style={styles.warning}>{voice.problem}</Text>}
        {signedIn && <Text style={styles.account}>{signedInEmail()}</Text>}
      </KeyboardAvoidingView>
      <StatusBar style="auto" />
    </SafeAreaView>
  );
}

function statusLine(status: ReturnType<typeof getStatus>, signedIn: boolean): string {
  const waiting = status.pending > 0 ? `${status.pending} waiting to sync` : null;
  if (status.state === 'syncing') return 'Syncing…';
  if (status.state === 'auth-required')
    return waiting ? `${waiting} · not signed in` : 'Not signed in';
  if (status.state === 'refused')
    return waiting ? `${waiting} · server refused this account` : 'Server refused this account';
  if (status.state === 'offline') return waiting ? `${waiting} · offline` : 'Offline';
  if (status.state === 'error') return `Sync problem: ${status.error ?? 'unknown'}`;
  if (!signedIn) return 'Not signed in';
  return waiting ?? 'All synced';
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff', paddingHorizontal: 16 },
  title: { fontSize: 32, fontWeight: '700', marginTop: 12 },
  status: { color: '#666', marginBottom: 12 },
  banner: { backgroundColor: '#eef4ff', padding: 12, borderRadius: 10, marginBottom: 12 },
  bannerText: { color: '#1a56db', fontWeight: '600', textAlign: 'center' },
  warning: { color: '#b45309', marginBottom: 12 },
  list: { flex: 1 },
  empty: { color: '#999', marginTop: 24, textAlign: 'center' },
  row: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#ddd' },
  rowText: { fontSize: 17 },
  inputRow: { flexDirection: 'row', gap: 8, paddingVertical: 8 },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 10,
    padding: 12,
    fontSize: 17,
  },
  button: {
    backgroundColor: '#111',
    borderRadius: 10,
    paddingHorizontal: 18,
    justifyContent: 'center',
  },
  buttonText: { color: '#fff', fontWeight: '600' },
  mic: {
    backgroundColor: '#e5e7eb',
    borderRadius: 10,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  micOn: { backgroundColor: '#fca5a5' },
  account: { color: '#999', fontSize: 12, textAlign: 'center', paddingBottom: 4 },
});
