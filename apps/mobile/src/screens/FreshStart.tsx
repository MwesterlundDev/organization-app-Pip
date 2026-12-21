import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { displayTitle, freshStartPlan, type FreshStart as Plan, type Task } from '@pip/core';

type Props = {
  tasks: Task[];
  nowMs: number;
  today: string;
  onConfirm: (plan: Plan) => void;
  onClose: () => void;
};

/** Shows exactly what will be kept, moved and dropped, and does nothing until you confirm. */
export function FreshStart({ tasks, nowMs, today, onConfirm, onClose }: Props) {
  const plan = freshStartPlan(tasks, { nowMs, today });
  const nothing = plan.move.length === 0 && plan.drop.length === 0;

  // Dropped tasks can't be reopened yet, so ask once more.
  const confirm = () =>
    Alert.alert('Start fresh?', 'Dropped tasks won’t come back.', [
      { text: 'Not yet', style: 'cancel' },
      { text: 'Start fresh', style: 'destructive', onPress: () => onConfirm(plan) },
    ]);

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.card}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.header}>
            <Text style={styles.title}>Fresh start</Text>
            <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button">
              <Text style={styles.close}>Close</Text>
            </Pressable>
          </View>
          <Text style={styles.intro}>
            Urgent tasks and those with a date ahead stay. The rest is let go.
          </Text>

          <Group label="Staying as they are" tasks={plan.keep} />
          <Group label="Moving to today" tasks={plan.move} />
          <Group label="Dropping" tasks={plan.drop} />

          {nothing ? (
            <Text style={styles.intro}>Nothing needs changing.</Text>
          ) : (
            <Pressable style={styles.button} onPress={confirm} accessibilityRole="button">
              <Text style={styles.buttonText}>Start fresh</Text>
            </Pressable>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

function Group({ label, tasks }: { label: string; tasks: Task[] }) {
  if (tasks.length === 0) return null;
  return (
    <View>
      <Text style={styles.section}>{label}</Text>
      {tasks.map((task) => (
        <Text key={task.taskId} style={styles.row}>
          {displayTitle(task)}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, backgroundColor: '#fafaf9' },
  content: { padding: 20, paddingBottom: 48 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: '#111827', fontSize: 24, fontWeight: '700' },
  close: { color: '#6b7280', fontSize: 15 },
  intro: { color: '#6b7280', fontSize: 16, lineHeight: 22, marginTop: 12 },
  section: {
    color: '#9ca3af',
    fontSize: 13,
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginTop: 24,
    marginBottom: 4,
  },
  row: {
    color: '#111827',
    fontSize: 17,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#e5e7eb',
  },
  button: {
    alignSelf: 'flex-start',
    marginTop: 32,
    backgroundColor: '#111827',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 28,
  },
  buttonText: { color: '#fff', fontSize: 17, fontWeight: '600' },
});
