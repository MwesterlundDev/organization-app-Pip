import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { addMonths, monthGrid } from '@pip/core';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/** A month to tap a day in. Days gone by can't be picked. Plain JavaScript, nothing native. */
export function DayPicker({
  today,
  selected,
  onPick,
}: {
  today: string;
  selected: string | null;
  onPick: (day: string) => void;
}) {
  const [month, setMonth] = useState(selected && selected > today ? selected : today);
  const [year, number] = month.split('-').map(Number) as [number, number];
  const canGoBack = month.slice(0, 7) > today.slice(0, 7);

  return (
    <View style={styles.picker}>
      <View style={styles.header}>
        <Pressable
          onPress={() => setMonth(addMonths(month, -1))}
          disabled={!canGoBack}
          hitSlop={12}
          accessibilityLabel="Previous month"
        >
          <Text style={[styles.arrow, !canGoBack && styles.faded]}>‹</Text>
        </Pressable>
        <Text style={styles.month}>
          {MONTHS[number - 1]} {year}
        </Text>
        <Pressable
          onPress={() => setMonth(addMonths(month, 1))}
          hitSlop={12}
          accessibilityLabel="Next month"
        >
          <Text style={styles.arrow}>›</Text>
        </Pressable>
      </View>

      <View style={styles.week}>
        {WEEKDAYS.map((letter, i) => (
          <Text key={i} style={styles.weekday}>
            {letter}
          </Text>
        ))}
      </View>

      {monthGrid(month).map((week, i) => (
        <View key={i} style={styles.week}>
          {week.map((day, j) =>
            day === null ? (
              <View key={j} style={styles.cell} />
            ) : (
              <Pressable
                key={j}
                style={[styles.cell, day === selected && styles.selected]}
                onPress={() => onPick(day)}
                disabled={day < today}
                accessibilityRole="button"
                accessibilityLabel={day}
              >
                <Text
                  style={[
                    styles.number,
                    day === today && styles.today,
                    day < today && styles.faded,
                    day === selected && styles.selectedText,
                  ]}
                >
                  {Number(day.slice(8))}
                </Text>
              </Pressable>
            ),
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  picker: { backgroundColor: '#fff', borderRadius: 14, padding: 12, marginTop: 12 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 8,
    marginBottom: 8,
  },
  arrow: { color: '#111827', fontSize: 28 },
  month: { color: '#111827', fontSize: 16, fontWeight: '600' },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', color: '#9ca3af', fontSize: 12 },
  cell: { flex: 1, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  selected: { backgroundColor: '#111827' },
  number: { color: '#111827', fontSize: 16 },
  today: { fontWeight: '800', textDecorationLine: 'underline' },
  faded: { color: '#d1d5db' },
  selectedText: { color: '#fff' },
});
