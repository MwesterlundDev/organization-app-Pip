import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { displayTitle, groupWeek, localDay, weekDayOf, type Task } from '@pip/core';
import { dayName } from '../dayName';

type Props = {
  tasks: Task[];
  nowMs: number;
  today: string;
  /** The detail behind the sync dot. */
  syncDetails: string;
  onOpen: (task: Task) => void;
  onFreshStart: () => void;
  onBack: () => void;
};

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Today, the next six days, Later and No day yet. No counts and nothing marked overdue. */
export function WeekList({
  tasks,
  nowMs,
  today,
  syncDetails,
  onOpen,
  onFreshStart,
  onBack,
}: Props) {
  const week = groupWeek(tasks, { nowMs, today });

  const row = (task: Task, showDay = false) => {
    const day = showDay ? weekDayOf(task, nowMs, today) : null;
    const due = task.deadline ? localDay(new Date(task.deadline)) : null;
    const tags = [
      day && dayName(day, today),
      task.isDeskJob && 'Desk job',
      task.isUrgent && 'Urgent',
      // Only dates still to come. A date gone by is never pointed out.
      due && due >= today && `Due ${dayName(due, today)}`,
    ].filter(Boolean);
    return (
      <Pressable
        key={task.taskId}
        style={styles.row}
        onPress={() => onOpen(task)}
        accessibilityRole="button"
      >
        <Text style={styles.name}>{displayTitle(task)}</Text>
        {tags.length > 0 && <Text style={styles.tags}>{tags.join(' · ')}</Text>}
      </Pressable>
    );
  };

  return (
    <View style={styles.screen}>
      <Pressable onPress={onBack} hitSlop={12} accessibilityRole="button">
        <Text style={styles.back}>‹ Back</Text>
      </Pressable>
      <ScrollView>
        {week.days.map(({ day, tasks: onDay }) => (
          <View key={day}>
            <Text style={[styles.heading, onDay.length === 0 && styles.emptyHeading]}>
              {capitalised(dayName(day, today))}
            </Text>
            {onDay.map((task) => row(task))}
          </View>
        ))}
        {week.later.length > 0 && (
          <View>
            <Text style={styles.heading}>Later</Text>
            {week.later.map((task) => row(task, true))}
          </View>
        )}
        {week.noDay.length > 0 && (
          <View>
            <Text style={styles.heading}>No day yet</Text>
            {week.noDay.map((task) => row(task))}
          </View>
        )}
        <Pressable
          style={styles.fresh}
          onPress={onFreshStart}
          hitSlop={8}
          accessibilityRole="button"
        >
          <Text style={styles.freshText}>Fresh start…</Text>
        </Pressable>
        <Text style={styles.sync}>{syncDetails}</Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  back: { color: '#2563eb', fontSize: 17, marginTop: 8, marginBottom: 4 },
  heading: { color: '#111827', fontSize: 20, fontWeight: '700', marginTop: 20, marginBottom: 4 },
  emptyHeading: { color: '#c4c8cf', fontWeight: '600', fontSize: 16, marginTop: 14 },
  row: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#e5e7eb',
  },
  name: { color: '#111827', fontSize: 17 },
  tags: { color: '#9ca3af', fontSize: 13, marginTop: 2 },
  fresh: { alignSelf: 'center', marginTop: 40 },
  freshText: { color: '#6b7280', fontSize: 16 },
  sync: { color: '#9ca3af', fontSize: 12, textAlign: 'center', marginVertical: 24 },
});
