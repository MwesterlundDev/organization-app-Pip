import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  displayTitle,
  isThinking,
  laterToday,
  TIMER_CHOICES,
  timeLeftMs,
  type Task,
  type TimerMinutes,
  type WhatNow,
} from '@pip/core';
import { NO_ALARM_LINE, startedLine, timeUpLine } from '../pipLines';

type Props = {
  now: WhatNow;
  nowMs: number;
  /** A line of Pip's after finishing or putting off something. Shown for a moment. */
  note: string | null;
  onStart: (task: Task, minutes: TimerMinutes) => void;
  /** The running timer should ring, and the phone won't. */
  noAlarm: boolean;
  onNotNow: (task: Task) => void;
  onDetails: (task: Task) => void;
  /** Pip is being asked again for this task's first step. */
  asking: boolean;
  onAskAgain: (task: Task) => void;
  /** Stop for now. `until` is an instant for later today, or null for tomorrow. */
  onStop: (task: Task, until: string | null) => void;
  onDone: (task: Task) => void;
};

/**
 * The face: one thing, its tiny first step, and Pip. Nothing else competes for attention, and
 * there are no counts or overdue marks anywhere.
 */
export function Face({
  now,
  nowMs,
  note,
  noAlarm,
  onStart,
  onNotNow,
  onDetails,
  onStop,
  onDone,
  asking,
  onAskAgain,
}: Props) {
  const { task, startedAt } = now;
  // Which task "stop here" was tapped on, so the question never carries over to another one.
  const [stopping, setStopping] = useState<string | null>(null);

  if (!task) {
    return (
      <View style={styles.face}>
        {note && <Text style={styles.note}>{note}</Text>}
        <Text style={styles.headline}>
          {now.onlyDeskJobsLeft ? 'Only desk jobs left.' : 'Nothing needs you right now.'}
        </Text>
        <Text style={styles.quiet}>
          {now.onlyDeskJobsLeft
            ? 'They’ll be waiting when you sit down at the Mac.'
            : 'Add something below when it comes to mind.'}
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.face}>
      {note && <Text style={styles.note}>{note}</Text>}
      <Text style={styles.title}>{displayTitle(task)}</Text>

      {task.firstStep ? (
        <>
          <Text style={styles.label}>First step</Text>
          <Text style={styles.step}>{task.firstStep.text}</Text>
        </>
      ) : asking || isThinking(task, nowMs) ? (
        <Text style={styles.thinking}>Pip is thinking…</Text>
      ) : (
        <>
          <Text style={styles.quiet}>Pip hasn&apos;t got a step for this one yet.</Text>
          <TextButton label="Ask Pip again" onPress={() => onAskAgain(task)} />
        </>
      )}

      <TextButton label="Details" onPress={() => onDetails(task)} />

      {startedAt === null ? (
        <>
          <Lengths label="Start for" onPick={(minutes) => onStart(task, minutes)} />
          <View style={styles.actions}>
            <Button label="Done" onPress={() => onDone(task)} />
          </View>
          <TextButton label="Not now" onPress={() => onNotNow(task)} />
        </>
      ) : (
        <Session
          left={timeLeftMs(task, startedAt, nowMs)}
          minutes={task.timerMinutes ?? TIMER_CHOICES[0]}
          noAlarm={noAlarm}
          nowMs={nowMs}
          stopping={stopping === task.taskId}
          onAskStop={() => setStopping(task.taskId)}
          onBack={() => setStopping(null)}
          onStop={(until) => {
            setStopping(null);
            onStop(task, until);
          }}
          onKeepGoing={(minutes) => onStart(task, minutes)}
          onDone={() => onDone(task)}
        />
      )}
    </View>
  );
}

/** A started task: the countdown, then the choice, and "when?" if you stop. */
function Session({
  left,
  minutes,
  noAlarm,
  nowMs,
  stopping,
  onAskStop,
  onBack,
  onStop,
  onKeepGoing,
  onDone,
}: {
  left: number;
  minutes: number;
  noAlarm: boolean;
  nowMs: number;
  stopping: boolean;
  onAskStop: () => void;
  onBack: () => void;
  onStop: (until: string | null) => void;
  onKeepGoing: (minutes: TimerMinutes) => void;
  onDone: () => void;
}) {
  if (stopping) {
    const later = laterToday(nowMs);
    return (
      <View style={styles.session}>
        <Text style={styles.pip}>When should it come back?</Text>
        <View style={styles.actions}>
          {later && <Button label="Later today" onPress={() => onStop(later)} />}
          <Button label="Tomorrow" onPress={() => onStop(null)} />
        </View>
        <TextButton label="Never mind" onPress={onBack} />
      </View>
    );
  }

  if (left === 0) {
    return (
      <View style={styles.session}>
        <Text style={styles.pip}>{timeUpLine(minutes)}</Text>
        <Lengths label="Keep going for" onPick={onKeepGoing} />
        <View style={styles.actions}>
          <Button label="Stop here" primary onPress={onAskStop} />
        </View>
        <TextButton label="It’s done" onPress={onDone} />
      </View>
    );
  }

  const seconds = Math.ceil(left / 1000);
  return (
    <View style={styles.session}>
      <Text style={styles.timer}>
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      </Text>
      <Text style={styles.pip}>{noAlarm ? NO_ALARM_LINE : startedLine(minutes)}</Text>
      <View style={styles.actions}>
        <Button label="Done" primary onPress={onDone} />
      </View>
      <TextButton label="Stop here" onPress={onAskStop} />
    </View>
  );
}

/** The three lengths, side by side. */
function Lengths({ label, onPick }: { label: string; onPick: (minutes: TimerMinutes) => void }) {
  return (
    <View style={styles.lengths}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.lengthRow}>
        {TIMER_CHOICES.map((minutes) => (
          <Button key={minutes} label={`${minutes} min`} primary onPress={() => onPick(minutes)} />
        ))}
      </View>
    </View>
  );
}

function Button({
  label,
  primary,
  onPress,
}: {
  label: string;
  primary?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={[styles.button, primary && styles.primary]}
      onPress={onPress}
      accessibilityRole="button"
    >
      <Text style={[styles.buttonText, primary && styles.primaryText]}>{label}</Text>
    </Pressable>
  );
}

function TextButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable style={styles.textButton} onPress={onPress} hitSlop={12} accessibilityRole="button">
      <Text style={styles.textButtonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  face: { flex: 1, justifyContent: 'center', paddingHorizontal: 8 },
  note: { color: '#6b7280', fontStyle: 'italic', fontSize: 16, marginBottom: 24 },
  title: { color: '#111827', fontSize: 32, fontWeight: '700', lineHeight: 40, marginBottom: 24 },
  label: { color: '#9ca3af', fontSize: 13, letterSpacing: 1, textTransform: 'uppercase' },
  step: { color: '#4b5563', fontSize: 20, lineHeight: 28, marginTop: 6 },
  thinking: { color: '#6b7280', fontSize: 26, fontStyle: 'italic' },
  headline: { color: '#111827', fontSize: 28, fontWeight: '700' },
  quiet: { color: '#6b7280', fontSize: 17, lineHeight: 24, marginTop: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 36 },
  button: {
    borderWidth: 2,
    borderColor: '#111827',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 28,
  },
  primary: { backgroundColor: '#111827' },
  buttonText: { color: '#111827', fontSize: 17, fontWeight: '600' },
  primaryText: { color: '#fff' },
  session: { marginTop: 32 },
  lengths: { marginTop: 28 },
  lengthRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 10 },
  timer: {
    color: '#111827',
    fontSize: 56,
    fontWeight: '300',
    fontVariant: ['tabular-nums'],
    marginBottom: 8,
  },
  pip: { color: '#6b7280', fontSize: 17, lineHeight: 24, fontStyle: 'italic' },
  textButton: { alignSelf: 'flex-start', marginTop: 20 },
  textButtonText: { color: '#6b7280', fontSize: 16 },
});
