import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  displayTitle,
  timeChoices,
  type ConverseOutcome,
  type Task,
  type TimeChoice,
} from '@pip/core';
import { askPip, type Turn } from '../converse';
import {
  NOT_NOW_OFFLINE_TYPED,
  NOT_NOW_OPENING,
  NOT_NOW_WHEN,
  SHRUNK_LINE,
  TIME_LINES,
  smallerStep,
} from '../pipLines';

/** Which quick answers to offer under the conversation. */
type Stage = 'start' | 'when' | 'shrunk' | 'ended';

type Props = {
  task: Task;
  /** The conversation changed the task. `pipSays` is shown back on the face. */
  onOutcome: (outcome: ConverseOutcome, pipSays: string, summary: string | null) => void;
  /** The conversation ended with no change, but with something worth remembering. */
  onNote: (summary: string) => void;
  onClose: () => void;
};

/**
 * "Not now": a short chat. Pip asks one question, and the sheet closes as soon as something is
 * decided. Without a connection the same buttons still work, using stock lines.
 */
export function NotNow({ task, onOutcome, onNote, onClose }: Props) {
  const [turns, setTurns] = useState<Turn[]>([{ role: 'pip', text: NOT_NOW_OPENING }]);
  const [stage, setStage] = useState<Stage>('start');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const showLatest = () => scroll.current?.scrollToEnd();

  // The sheet is a card that starts partway down the screen, but the keyboard is measured from
  // the top of the screen. The card sits on the bottom edge, so the gap above it is whatever
  // height it doesn't take up.
  const { height: windowHeight } = useWindowDimensions();
  const [cardHeight, setCardHeight] = useState(windowHeight);

  // A reply that arrives after the sheet is closed must not change anything.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const shrinkOffline = () => {
    const shrinkLevel = (task.firstStep?.shrinkLevel ?? 0) + 1;
    const step = smallerStep(shrinkLevel);
    onOutcome({ type: 'StepShrunk', step, shrinkLevel }, SHRUNK_LINE, null);
  };

  const settle = (choice: TimeChoice) => onOutcome(choice.outcome, TIME_LINES[choice.id], null);

  /** Send a turn. `answered` says which quick answer it was, if it was one. */
  const say = async (words: string, answered?: 'too_big' | 'bad_timing' | TimeChoice) => {
    const history: Turn[] = [...turns, { role: 'user', text: words }];
    setTurns(history);
    setText('');
    setBusy(true);
    const reply = await askPip(task, history);
    if (!open.current) return;
    setBusy(false);

    if (!reply) {
      setOffline(true);
      if (answered === 'too_big') return shrinkOffline();
      if (typeof answered === 'object') return settle(answered);
      const line = answered === 'bad_timing' ? NOT_NOW_WHEN : NOT_NOW_OFFLINE_TYPED;
      setStage(answered === 'bad_timing' ? 'when' : 'start');
      return setTurns([...history, { role: 'pip', text: line }]);
    }

    setOffline(false);
    if (reply.outcome) return onOutcome(reply.outcome, reply.reply, reply.summary);
    setTurns([...history, { role: 'pip', text: reply.reply }]);
    if (reply.summary) {
      onNote(reply.summary);
      return setStage('ended');
    }
    if (answered === 'too_big') setStage('shrunk');
    else if (answered === 'bad_timing') setStage('when');
  };

  const times = timeChoices(Date.now());

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.card} onLayout={(e) => setCardHeight(e.nativeEvent.layout.height)}>
        <KeyboardAvoidingView
          style={styles.card}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={windowHeight - cardHeight}
        >
          <View style={styles.sheet}>
            <View style={styles.header}>
              <Text style={styles.task} numberOfLines={2}>
                {displayTitle(task)}
              </Text>
              <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button">
                <Text style={styles.close}>Close</Text>
              </Pressable>
            </View>

            <ScrollView
              ref={scroll}
              style={styles.chat}
              keyboardShouldPersistTaps="handled"
              onContentSizeChange={showLatest}
              // The keyboard shrinks the chat, so keep the last line in view.
              onLayout={showLatest}
            >
              {turns.map((turn, i) => (
                <Text key={i} style={turn.role === 'pip' ? styles.pip : styles.me}>
                  {turn.text}
                </Text>
              ))}
              {busy && <Text style={styles.thinking}>Pip is thinking…</Text>}
            </ScrollView>

            {offline && (
              <Text style={styles.offline}>Pip can’t be reached, so these are stock lines.</Text>
            )}

            {!busy && (
              <View style={styles.chips}>
                {stage === 'start' && (
                  <>
                    <Chip label="Too big" onPress={() => void say('Too big', 'too_big')} />
                    <Chip label="Bad timing" onPress={() => void say('Bad timing', 'bad_timing')} />
                  </>
                )}
                {stage === 'when' &&
                  times.map((choice) => (
                    <Chip
                      key={choice.id}
                      label={choice.label}
                      onPress={() => (offline ? settle(choice) : void say(choice.label, choice))}
                    />
                  ))}
                {stage === 'shrunk' && (
                  <>
                    <Chip label="Okay" onPress={() => void say('Okay, I’ll do that')} />
                    <Chip
                      label="Still too big"
                      onPress={() => void say('Still too big', 'too_big')}
                    />
                  </>
                )}
                {stage === 'ended' && <Chip label="Okay" onPress={onClose} />}
              </View>
            )}

            {stage !== 'ended' && (
              <TextInput
                style={styles.input}
                placeholder="Or say it your way"
                placeholderTextColor="#9ca3af"
                value={text}
                onChangeText={setText}
                editable={!busy}
                maxLength={500}
                returnKeyType="send"
                submitBehavior="submit"
                onSubmitEditing={() => text.trim() && !busy && void say(text.trim())}
              />
            )}
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

function Chip({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable style={styles.chip} onPress={onPress} accessibilityRole="button">
      <Text style={styles.chipText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, backgroundColor: '#fafaf9' },
  // The bottom padding also keeps the text box clear of the home indicator.
  sheet: { flex: 1, padding: 20, paddingBottom: 34 },
  header: { flexDirection: 'row', justifyContent: 'space-between', gap: 16 },
  task: { flex: 1, color: '#111827', fontSize: 17, fontWeight: '600' },
  close: { color: '#6b7280', fontSize: 15 },
  chat: { flex: 1, marginTop: 20 },
  pip: { color: '#111827', fontSize: 20, lineHeight: 28, marginBottom: 16, marginRight: 32 },
  me: {
    alignSelf: 'flex-end',
    overflow: 'hidden',
    backgroundColor: '#e5e7eb',
    borderRadius: 14,
    color: '#111827',
    fontSize: 17,
    paddingVertical: 8,
    paddingHorizontal: 14,
    marginBottom: 16,
    marginLeft: 32,
  },
  thinking: { color: '#6b7280', fontSize: 17, fontStyle: 'italic' },
  offline: { color: '#9ca3af', fontSize: 13, marginTop: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginVertical: 12 },
  chip: {
    borderWidth: 2,
    borderColor: '#111827',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 18,
  },
  chipText: { color: '#111827', fontSize: 16, fontWeight: '600' },
  input: {
    borderWidth: 1,
    borderColor: '#e5e7eb',
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 12,
    fontSize: 17,
  },
});
