import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { displayTitle, type Queued, type Task } from '@pip/core';

type Props = {
  /** What the face will offer, in order. */
  items: Queued[];
  /** Move within the tasks that haven't been started, by their place in that list. */
  onMove: (list: Task[], from: number, to: number) => void;
  onOpen: (task: Task) => void;
  onBack: () => void;
};

/** Everything that's ready now, in the order you'll get it. The first one is on the face. */
export function TodayQueue({ items, onMove, onOpen, onBack }: Props) {
  // A started task is pinned to the front, so it has no arrows and nothing moves above it.
  const running = items.filter((i) => i.startedAt !== null).map((i) => i.task);
  const movable = items.filter((i) => i.startedAt === null).map((i) => i.task);

  return (
    <View style={styles.screen}>
      <Pressable onPress={onBack} hitSlop={12} accessibilityRole="button">
        <Text style={styles.back}>‹ Back</Text>
      </Pressable>
      <Text style={styles.title}>Today</Text>
      <ScrollView>
        {items.length === 0 && <Text style={styles.empty}>Nothing needs you right now.</Text>}

        {running.map((task) => (
          <View key={task.taskId} style={styles.row}>
            <Pressable style={styles.text} onPress={() => onOpen(task)}>
              <Text style={styles.name}>{displayTitle(task)}</Text>
              <Text style={styles.tag}>In progress</Text>
            </Pressable>
          </View>
        ))}

        {movable.map((task, i) => (
          <View key={task.taskId} style={styles.row}>
            <Pressable style={styles.text} onPress={() => onOpen(task)}>
              <Text style={styles.name}>{displayTitle(task)}</Text>
              {task.isUrgent && <Text style={styles.tag}>Urgent</Text>}
            </Pressable>
            <Arrow
              symbol="⤒"
              label={`Move to the top: ${displayTitle(task)}`}
              disabled={i === 0}
              onPress={() => onMove(movable, i, 0)}
            />
            <Arrow
              symbol="↑"
              label={`Move up: ${displayTitle(task)}`}
              disabled={i === 0}
              onPress={() => onMove(movable, i, i - 1)}
            />
            <Arrow
              symbol="↓"
              label={`Move down: ${displayTitle(task)}`}
              disabled={i === movable.length - 1}
              onPress={() => onMove(movable, i, i + 1)}
            />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function Arrow({
  symbol,
  label,
  disabled,
  onPress,
}: {
  symbol: string;
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={styles.arrow}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text style={[styles.symbol, disabled && styles.faded]}>{symbol}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  back: { color: '#2563eb', fontSize: 17, marginTop: 8 },
  title: { color: '#111827', fontSize: 28, fontWeight: '700', marginVertical: 12 },
  empty: { color: '#9ca3af', marginTop: 24, textAlign: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#e5e7eb',
  },
  text: { flex: 1, paddingVertical: 12, paddingRight: 8 },
  name: { color: '#111827', fontSize: 17 },
  tag: { color: '#9ca3af', fontSize: 13, marginTop: 2 },
  arrow: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  symbol: { color: '#111827', fontSize: 22 },
  faded: { color: '#d1d5db' },
});
