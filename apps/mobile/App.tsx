import { StatusBar } from 'expo-status-bar';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentRef,
} from 'react';
import {
  Alert,
  AppState,
  Linking,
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
import { importInbox } from './src/inbox';
import { parseAddLink } from './src/links';
import { controller, getStatus, startSync, subscribeToStatus } from './src/sync';
import { useVoiceCapture } from './src/useVoiceCapture';

const openTasks = () => store.listTasks({ status: 'open' });

export default function App() {
  const status = useSyncExternalStore(subscribeToStatus, getStatus);
  const signedIn = useSyncExternalStore(subscribeToAuth, isSignedIn);
  const [text, setText] = useState('');
  const [fromVoice, setFromVoice] = useState(false);
  const [tasks, setTasks] = useState<Task[]>(() => openTasks());

  useEffect(startSync, []);
  // Refresh the list whenever sync finishes, since a sync can bring in tasks from other devices.
  useEffect(() => setTasks(openTasks()), [status]);

  const voice = useVoiceCapture((transcript) => {
    setText(transcript);
    setFromVoice(true);
  });

  // Pick up anything added with Siri, now and each time the app comes forward.
  useEffect(() => {
    const pickUp = async () => {
      if ((await importInbox()) === 0) return;
      setTasks(openTasks());
      controller.notifyWrite();
    };
    void pickUp();
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void pickUp();
    });
    return () => listener.remove();
  }, []);

  // pip://add?text=... from a shortcut. Works when Pip is closed (the first link) or open.
  useEffect(() => {
    const handle = (url: string | null | undefined) => {
      const link = url ? parseAddLink(url) : null;
      if (!link) return;
      store.capture(link.text, link.source);
      setTasks(openTasks());
      controller.notifyWrite();
    };
    void Linking.getInitialURL().then(handle);
    const subscription = Linking.addEventListener('url', (event) => handle(event.url));
    return () => subscription.remove();
  }, []);

  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const { cancel: cancelVoice } = voice;

  const add = useCallback(() => {
    if (!text.trim()) return;
    store.capture(text, fromVoice ? 'voice' : 'text');
    cancelVoice();
    input.current?.clear();
    setText('');
    setFromVoice(false);
    setTasks(openTasks());
    controller.notifyWrite();
  }, [text, fromVoice, cancelVoice]);

  // A closed task can't be reopened yet, so ask before writing the event.
  const checkOff = useCallback((task: Task) => {
    Alert.alert('Done with this?', displayTitle(task), [
      { text: 'Not yet', style: 'cancel' },
      {
        text: 'Done',
        onPress: () => {
          store.record(task.taskId, 'Done', {});
          setTasks(openTasks());
          controller.notifyWrite();
        },
      },
    ]);
  }, []);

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
          ListEmptyComponent={<Text style={styles.empty}>Nothing to do. Add something.</Text>}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <Pressable
                style={styles.check}
                onPress={() => checkOff(item)}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={`Mark done: ${displayTitle(item)}`}
              />
              <Text style={styles.rowText}>{displayTitle(item)}</Text>
            </View>
          )}
        />

        <View style={styles.inputRow}>
          <TextInput
            ref={input}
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
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#ddd',
  },
  rowText: { flex: 1, fontSize: 17 },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: '#999' },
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
