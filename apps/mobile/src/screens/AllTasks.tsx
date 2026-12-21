import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { displayTitle, type Task } from '@pip/core';

/**
 * Every open task, so nothing is hidden while the week list is still to come. Temporary.
 * Checking one off asks first, because a closed task can't be reopened yet.
 */
export function AllTasks({
  tasks,
  onDone,
  onBack,
}: {
  tasks: Task[];
  onDone: (task: Task) => void;
  onBack: () => void;
}) {
  const checkOff = (task: Task) =>
    Alert.alert('Done with this?', displayTitle(task), [
      { text: 'Not yet', style: 'cancel' },
      { text: 'Done', onPress: () => onDone(task) },
    ]);

  return (
    <View style={styles.screen}>
      <Pressable onPress={onBack} hitSlop={12}>
        <Text style={styles.back}>‹ Back</Text>
      </Pressable>
      <Text style={styles.title}>Everything</Text>
      <FlatList
        data={tasks}
        keyExtractor={(task) => task.taskId}
        ListEmptyComponent={<Text style={styles.empty}>Nothing open.</Text>}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <Pressable
              style={styles.check}
              onPress={() => checkOff(item)}
              hitSlop={12}
              accessibilityLabel={`Mark done: ${displayTitle(item)}`}
            />
            <View style={styles.text}>
              <Text style={styles.name}>{displayTitle(item)}</Text>
              {item.isDeskJob && <Text style={styles.tag}>Desk job</Text>}
            </View>
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  back: { color: '#2563eb', fontSize: 17, marginTop: 8 },
  title: { fontSize: 28, fontWeight: '700', marginVertical: 12 },
  empty: { color: '#9ca3af', marginTop: 24, textAlign: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#e5e7eb',
  },
  text: { flex: 1 },
  name: { fontSize: 17 },
  tag: { color: '#9ca3af', fontSize: 13, marginTop: 2 },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: '#9ca3af' },
});
