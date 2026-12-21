import { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { addDays, deadlineForDay, displayTitle, localDay, type Task } from '@pip/core';
import { DayPicker } from '../components/DayPicker';
import { dayName } from '../dayName';

export type TaskChange = { isDeskJob?: boolean; isUrgent?: boolean; deadline?: string | null };

type Props = {
  task: Task;
  today: string;
  onChange: (change: TaskChange) => void;
  onMove: (day: string) => void;
  onDone: () => void;
  onDrop: () => void;
  onClose: () => void;
};

/** Everything you can change about a task. Each change is saved as you make it. */
export function TaskSheet({ task, today, onChange, onMove, onDone, onDrop, onClose }: Props) {
  const [picking, setPicking] = useState<'due' | 'move' | null>(null);
  const due = task.deadline ? localDay(new Date(task.deadline)) : null;
  // A snooze lasts until a moment, a move until a day. Either way, show the day it's back.
  const when = task.scheduledFor;
  const backOn = !when ? null : when.kind === 'day' ? when.day : localDay(new Date(when.until));
  const waiting = backOn !== null && backOn > today ? backOn : null;
  const tomorrow = addDays(today, 1);

  // A closed task can't be reopened yet, so ask first.
  const confirmDone = () =>
    Alert.alert('Done with this?', displayTitle(task), [
      { text: 'Not yet', style: 'cancel' },
      { text: 'Done', onPress: onDone },
    ]);

  const confirmDrop = () =>
    Alert.alert('Drop this?', `${displayTitle(task)}\n\nIt won’t come back.`, [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Drop', style: 'destructive', onPress: onDrop },
    ]);

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.card}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.header}>
            <Text style={styles.title}>{displayTitle(task)}</Text>
            <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button">
              <Text style={styles.close}>Close</Text>
            </Pressable>
          </View>

          <View style={styles.chips}>
            <Chip label="Done" selected={false} onPress={confirmDone} />
          </View>

          <Toggle
            label="Urgent"
            value={task.isUrgent}
            onValueChange={(isUrgent) => onChange({ isUrgent })}
          />
          <Toggle
            label="Desk job"
            hint="Waits for the Mac"
            value={task.isDeskJob}
            onValueChange={(isDeskJob) => onChange({ isDeskJob })}
          />

          <Text style={styles.section}>Due</Text>
          <View style={styles.chips}>
            <Chip
              label="No date"
              selected={due === null}
              onPress={() => {
                setPicking(null);
                if (due !== null) onChange({ deadline: null });
              }}
            />
            <Chip
              label={due ? dayName(due, today) : 'Pick a day'}
              selected={due !== null}
              onPress={() => setPicking(picking === 'due' ? null : 'due')}
            />
          </View>
          {picking === 'due' && (
            <DayPicker
              today={today}
              selected={due}
              onPick={(day) => {
                setPicking(null);
                onChange({ deadline: deadlineForDay(day) });
              }}
            />
          )}

          <Text style={styles.section}>Move to</Text>
          {waiting && <Text style={styles.hint}>Coming back {dayName(waiting, today)}</Text>}
          <View style={styles.chips}>
            <Chip label="Today" selected={false} onPress={() => onMove(today)} />
            <Chip
              label="Tomorrow"
              selected={waiting === tomorrow}
              onPress={() => onMove(tomorrow)}
            />
            <Chip
              label={waiting && waiting !== tomorrow ? dayName(waiting, today) : 'Another day'}
              selected={waiting !== null && waiting !== tomorrow}
              onPress={() => setPicking(picking === 'move' ? null : 'move')}
            />
          </View>
          {picking === 'move' && (
            <DayPicker
              today={today}
              selected={waiting}
              onPick={(day) => {
                setPicking(null);
                onMove(day);
              }}
            />
          )}

          <Pressable style={styles.drop} onPress={confirmDrop} accessibilityRole="button">
            <Text style={styles.dropText}>Drop this task</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

function Toggle({
  label,
  hint,
  value,
  onValueChange,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
}) {
  return (
    <View style={styles.toggle}>
      <View>
        <Text style={styles.label}>{label}</Text>
        {hint && <Text style={styles.hint}>{hint}</Text>}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{ true: '#111827' }}
        accessibilityLabel={label}
      />
    </View>
  );
}

function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={[styles.chip, selected && styles.chipSelected]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, backgroundColor: '#fafaf9' },
  content: { padding: 20, paddingBottom: 48 },
  header: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, marginBottom: 16 },
  title: { flex: 1, color: '#111827', fontSize: 24, fontWeight: '700', lineHeight: 30 },
  close: { color: '#6b7280', fontSize: 15 },
  toggle: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#e5e7eb',
  },
  label: { color: '#111827', fontSize: 17 },
  hint: { color: '#9ca3af', fontSize: 13, marginTop: 2 },
  section: {
    color: '#9ca3af',
    fontSize: 13,
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginTop: 24,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 10 },
  chip: {
    borderWidth: 2,
    borderColor: '#111827',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  chipSelected: { backgroundColor: '#111827' },
  chipText: { color: '#111827', fontSize: 16, fontWeight: '600' },
  chipTextSelected: { color: '#fff' },
  drop: { alignSelf: 'center', marginTop: 40, padding: 8 },
  dropText: { color: '#6b7280', fontSize: 16 },
});
