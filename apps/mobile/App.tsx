import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Alert,
  AppState,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  alarmAt,
  displayTitle,
  isThinking,
  localDay,
  moveInQueue,
  outcomeEvent,
  queue,
  timeLeftMs,
  tomorrow,
  whatNow,
  type ConverseOutcome,
  type FreshStart as FreshStartPlan,
  type Task,
  type TimerMinutes,
} from '@pip/core';
import { syncAlarm } from './src/alarm';
import { askForStep } from './src/converse';
import { isSignedIn, signIn, signedInEmail, subscribeToAuth } from './src/auth';
import { CaptureBar } from './src/components/CaptureBar';
import { isConfigured } from './src/config';
import { store } from './src/db';
import { importInbox } from './src/inbox';
import { parseAddLink } from './src/links';
import {
  DROPPED_LINE,
  FRESH_START_LINE,
  LATER_TODAY_LINE,
  NO_STEP_LINE,
  TOMORROW_LINE,
  doneLine,
} from './src/pipLines';
import { Face } from './src/screens/Face';
import { FreshStart } from './src/screens/FreshStart';
import { NotNow } from './src/screens/NotNow';
import { TodayQueue } from './src/screens/TodayQueue';
import { TaskSheet, type TaskChange } from './src/screens/TaskSheet';
import { WeekList } from './src/screens/WeekList';
import { controller, getStatus, startSync, subscribeToStatus } from './src/sync';

const openTasks = () => store.listTasks({ status: 'open' });

export default function App() {
  const status = useSyncExternalStore(subscribeToStatus, getStatus);
  const signedIn = useSyncExternalStore(subscribeToAuth, isSignedIn);
  const [tasks, setTasks] = useState<Task[]>(() => openTasks());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [note, setNote] = useState<string | null>(null);
  const [screen, setScreen] = useState<'face' | 'today' | 'week'>('face');
  // The task being talked over, as it was when "not now" was tapped.
  const [notNow, setNotNow] = useState<Task | null>(null);
  // The task whose sheet is open. Looked up by id, so the sheet shows each change at once.
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [freshStart, setFreshStart] = useState(false);
  // The task Pip is being asked about again.
  const [askingId, setAskingId] = useState<string | null>(null);

  useEffect(startSync, []);
  // Refresh whenever sync finishes, since a sync can bring in tasks and Pip's first steps.
  useEffect(() => setTasks(openTasks()), [status]);

  const options = useMemo(
    () => ({ nowMs, today: localDay(new Date(nowMs)), includeDeskJobs: false }),
    [nowMs],
  );
  const now = useMemo(() => whatNow(tasks, options), [tasks, options]);

  // Time moves on: a snoozed task comes back, and "Pip is thinking…" runs out. Tick every
  // second only while the countdown is running.
  const counting = now.startedAt !== null && timeLeftMs(now.task!, now.startedAt, nowMs) > 0;
  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), counting ? 1_000 : 5_000);
    return () => clearInterval(tick);
  }, [counting]);

  // Timers pause in the background, so catch the clock up as soon as the app is back.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNowMs(Date.now());
    });
    return () => subscription.remove();
  }, []);

  // Keep the phone's alarm in step with the running timer, however it was changed.
  const ringAt =
    now.task !== null && now.startedAt !== null ? alarmAt(now.task, now.startedAt) : null;
  const ringTitle = now.task ? displayTitle(now.task) : '';
  const [noAlarm, setNoAlarm] = useState(false);
  useEffect(() => {
    let current = true;
    void syncAlarm(ringAt, ringTitle).then((ok) => current && setNoAlarm(!ok));
    return () => {
      current = false;
    };
  }, [ringAt, ringTitle]);

  // While Pip is working on the face's task, look for its answer every few seconds.
  const waitingForPip = now.task !== null && isThinking(now.task, nowMs);
  useEffect(() => {
    if (!waitingForPip) return;
    const poll = setInterval(() => void controller.runNow(), 3_000);
    return () => clearInterval(poll);
  }, [waitingForPip]);

  // The note after finishing something fades by itself.
  useEffect(() => {
    if (!note) return;
    const fade = setTimeout(() => setNote(null), 7_000);
    return () => clearTimeout(fade);
  }, [note]);

  const capture = useCallback((text: string, source: 'text' | 'voice') => {
    store.capture(text, source);
    setNowMs(Date.now());
    setTasks(openTasks());
    controller.notifyWrite();
  }, []);

  /** Show what was just written, and send it. */
  const afterWrite = useCallback((pipSays: string | null) => {
    setNote(pipSays);
    setNowMs(Date.now());
    setTasks(openTasks());
    controller.notifyWrite();
  }, []);

  // "Keep going" is another start, for as long as you pick.
  const start = useCallback(
    (task: Task, minutes: TimerMinutes) => {
      store.record(task.taskId, 'Started', { minutes });
      afterWrite(null);
    },
    [afterWrite],
  );

  const stop = useCallback(
    (task: Task, until: string | null) => {
      if (until) store.record(task.taskId, 'Snoozed', { reason: 'bad_timing', until });
      else store.record(task.taskId, 'MovedToDay', { day: tomorrow(Date.now()) });
      afterWrite(until ? LATER_TODAY_LINE : TOMORROW_LINE);
    },
    [afterWrite],
  );

  const done = useCallback(
    (task: Task) => {
      setDetailsId(null);
      store.record(task.taskId, 'Done', {});
      afterWrite(doneLine());
    },
    [afterWrite],
  );

  const decided = useCallback(
    (task: Task, outcome: ConverseOutcome, pipSays: string, summary: string | null) => {
      const { type, payload } = outcomeEvent(outcome);
      store.record(task.taskId, type, payload, summary ? { summary } : undefined);
      setNotNow(null);
      afterWrite(pipSays);
    },
    [afterWrite],
  );

  const remember = useCallback(
    (task: Task, summary: string) => {
      store.record(task.taskId, 'PipNote', {}, { summary });
      afterWrite(null);
    },
    [afterWrite],
  );

  const details = tasks.find((t) => t.taskId === detailsId) ?? null;
  const openDetails = useCallback((task: Task) => setDetailsId(task.taskId), []);

  const change = useCallback(
    (task: Task, update: TaskChange) => {
      // Making something urgent or giving it a date lets the usual order move it up again.
      const unplace =
        task.position !== null && (update.isUrgent !== undefined || update.deadline !== undefined);
      store.record(task.taskId, 'TaskUpdated', {
        ...update,
        ...(unplace ? { position: null } : {}),
      });
      afterWrite(null);
    },
    [afterWrite],
  );

  const move = useCallback(
    (task: Task, day: string) => {
      store.record(task.taskId, 'MovedToDay', { day });
      afterWrite(null);
    },
    [afterWrite],
  );

  const drop = useCallback(
    (task: Task) => {
      store.record(task.taskId, 'Dropped', {});
      setDetailsId(null);
      afterWrite(DROPPED_LINE);
    },
    [afterWrite],
  );

  const reorder = useCallback(
    (list: Task[], from: number, to: number) => {
      for (const { taskId, position } of moveInQueue(list, from, to)) {
        store.record(taskId, 'TaskUpdated', { position });
      }
      afterWrite(null);
    },
    [afterWrite],
  );

  const askAgain = useCallback(
    async (task: Task) => {
      setAskingId(task.taskId);
      const reply = await askForStep(task);
      setAskingId(null);
      // Things may have moved on while Pip was thinking.
      const current = store.getTask(task.taskId);
      if (!current || current.status !== 'open' || current.firstStep) return;
      if (reply?.outcome?.type !== 'FirstStepSuggested') return setNote(NO_STEP_LINE);
      const { type, payload } = outcomeEvent(reply.outcome);
      store.record(task.taskId, type, payload);
      if (reply.title && !current.title) {
        store.record(task.taskId, 'TaskUpdated', { title: reply.title });
      }
      afterWrite(null);
    },
    [afterWrite],
  );

  const startFresh = useCallback(
    (plan: FreshStartPlan) => {
      const today = localDay(new Date());
      for (const task of plan.move) store.record(task.taskId, 'MovedToDay', { day: today });
      for (const task of plan.drop) {
        store.record(task.taskId, 'Dropped', { reason: 'fresh start' });
      }
      setFreshStart(false);
      setScreen('face');
      afterWrite(FRESH_START_LINE);
    },
    [afterWrite],
  );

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
      setNowMs(Date.now());
      setTasks(openTasks());
      controller.notifyWrite();
    };
    void Linking.getInitialURL().then(handle);
    const subscription = Linking.addEventListener('url', (event) => handle(event.url));
    return () => subscription.remove();
  }, []);

  const onSignIn = useCallback(async () => {
    try {
      await signIn();
    } catch (error) {
      Alert.alert('Could not sign in', error instanceof Error ? error.message : String(error));
    }
  }, []);

  const syncDetails = [statusLine(status, signedIn), signedInEmail()].filter(Boolean).join('\n');
  const showSyncDetails = () => Alert.alert('Sync', syncDetails);

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView
        style={styles.screen}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {screen === 'today' ? (
          <TodayQueue
            items={queue(tasks, options)}
            onMove={reorder}
            onOpen={openDetails}
            onBack={() => setScreen('face')}
          />
        ) : screen === 'week' ? (
          <WeekList
            tasks={tasks}
            nowMs={nowMs}
            today={localDay(new Date(nowMs))}
            syncDetails={syncDetails}
            onOpen={openDetails}
            onFreshStart={() => setFreshStart(true)}
            onBack={() => setScreen('face')}
          />
        ) : (
          <>
            <View style={styles.header}>
              <Text style={styles.wordmark}>Pip</Text>
              <View style={styles.headerRight}>
                <Pressable onPress={() => setScreen('today')} hitSlop={12}>
                  <Text style={styles.link}>Today</Text>
                </Pressable>
                <Pressable onPress={() => setScreen('week')} hitSlop={12}>
                  <Text style={styles.link}>Week</Text>
                </Pressable>
                <Pressable onPress={showSyncDetails} hitSlop={12} accessibilityLabel="Sync status">
                  <View style={[styles.dot, { backgroundColor: dotColor(status, signedIn) }]} />
                </Pressable>
              </View>
            </View>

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

            <Face
              now={now}
              nowMs={nowMs}
              note={note}
              noAlarm={noAlarm}
              onStart={start}
              onNotNow={setNotNow}
              onDetails={openDetails}
              asking={now.task !== null && now.task.taskId === askingId}
              onAskAgain={askAgain}
              onStop={stop}
              onDone={done}
            />
          </>
        )}
        <CaptureBar onCapture={capture} />
      </KeyboardAvoidingView>
      {notNow && (
        <NotNow
          task={notNow}
          onOutcome={(outcome, pipSays, summary) => decided(notNow, outcome, pipSays, summary)}
          onNote={(summary) => remember(notNow, summary)}
          onClose={() => setNotNow(null)}
        />
      )}
      {details && (
        <TaskSheet
          task={details}
          today={localDay(new Date(nowMs))}
          onChange={(update) => change(details, update)}
          onMove={(day) => move(details, day)}
          onDone={() => done(details)}
          onDrop={() => drop(details)}
          onClose={() => setDetailsId(null)}
        />
      )}
      {freshStart && (
        <FreshStart
          tasks={tasks}
          nowMs={nowMs}
          today={localDay(new Date(nowMs))}
          onConfirm={startFresh}
          onClose={() => setFreshStart(false)}
        />
      )}
      <StatusBar style="auto" />
    </SafeAreaView>
  );
}

/** A quiet colour for sync, never red: green when settled, amber when something is waiting. */
function dotColor(status: ReturnType<typeof getStatus>, signedIn: boolean): string {
  const settled = status.state === 'idle' && status.pending === 0 && signedIn;
  return settled ? '#86efac' : '#fcd34d';
}

/** The detail behind the dot. Shown only when you tap it. */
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
  screen: { flex: 1, backgroundColor: '#fafaf9', paddingHorizontal: 20 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
  },
  wordmark: { fontSize: 22, fontWeight: '700', color: '#111827' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  link: { color: '#6b7280', fontSize: 15 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  banner: { backgroundColor: '#eef4ff', padding: 12, borderRadius: 10, marginTop: 12 },
  bannerText: { color: '#1a56db', fontWeight: '600', textAlign: 'center' },
  warning: { color: '#b45309', marginTop: 12 },
});
