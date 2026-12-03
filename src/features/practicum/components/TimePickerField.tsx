import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '../../../components/Text';
import { colors, fontWeights, radius, spacing, typography } from '../theme';

type TimePickerFieldProps = {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  disabled?: boolean;
};

function splitTime(value: string): [string, string] {
  const [hour = '00', minute = '00'] = value.split(':');
  return [hour, minute];
}

export function TimePickerField({ label, value, options, onChange, disabled = false }: TimePickerFieldProps) {
  const [visible, setVisible] = useState(false);
  const [draftHour, setDraftHour] = useState('00');
  const [draftMinute, setDraftMinute] = useState('00');
  const hours = useMemo(() => [...new Set(options.map((option) => option.slice(0, 2)))], [options]);
  const minutes = options.filter((option) => option.startsWith(`${draftHour}:`)).map((option) => option.slice(3));

  function openPicker() {
    if (disabled) return;
    const initial = options.includes(value) ? value : options[0];
    if (initial) {
      const [hour, minute] = splitTime(initial);
      setDraftHour(hour);
      setDraftMinute(minute);
    } else {
      setDraftHour(hours[0] ?? '00');
      setDraftMinute('00');
    }
    setVisible(true);
  }

  function chooseHour(hour: string) {
    setDraftHour(hour);
    setDraftMinute(options.find((option) => option.startsWith(`${hour}:`))?.slice(3) ?? '00');
  }

  const selectedTime = `${draftHour}:${draftMinute}`;

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}${value ? `, ${value}` : ''}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={openPicker}
        style={({ pressed }) => [styles.input, disabled && styles.disabled, pressed && !disabled && styles.pressed]}
      >
        <Text style={value ? styles.value : styles.placeholder}>{value || 'Pilih jam'}</Text>
        <Text style={styles.clockIcon}>◷</Text>
      </Pressable>

      <Modal visible={visible} transparent animationType="fade" onRequestClose={() => setVisible(false)}>
        <View style={styles.modalRoot}>
          <Pressable style={styles.backdrop} onPress={() => setVisible(false)} />
          <View style={styles.modalCard}>
            <Text style={styles.eyebrow}>PILIH {label.toUpperCase()}</Text>
            <Text style={styles.modalTitle}>{selectedTime}</Text>
            {options.length === 0 ? (
              <Text style={styles.empty}>Tidak ada jam yang tersedia untuk tanggal ini.</Text>
            ) : (
              <View style={styles.pickers}>
                <View style={styles.column}>
                  <Text style={styles.columnLabel}>Jam</Text>
                  <ScrollView
                    style={styles.list}
                    nestedScrollEnabled
                    showsVerticalScrollIndicator
                  >
                    {hours.map((hour) => (
                      <Pressable key={hour} accessibilityRole="button" accessibilityLabel={`Jam ${hour}`}
                        accessibilityState={{ selected: draftHour === hour }} onPress={() => chooseHour(hour)}
                        style={[styles.option, draftHour === hour && styles.selected]}>
                        <Text style={[styles.optionText, draftHour === hour && styles.selectedText]}>{hour}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
                <View style={styles.column}>
                  <Text style={styles.columnLabel}>Menit</Text>
                  <ScrollView
                    style={styles.list}
                    nestedScrollEnabled
                    showsVerticalScrollIndicator
                  >
                    {minutes.map((minute) => (
                      <Pressable key={minute} accessibilityRole="button" accessibilityLabel={`Menit ${minute}`}
                        accessibilityState={{ selected: draftMinute === minute }}
                        onPress={() => setDraftMinute(minute)} style={[styles.option, draftMinute === minute && styles.selected]}>
                        <Text style={[styles.optionText, draftMinute === minute && styles.selectedText]}>{minute}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              </View>
            )}
            <Pressable accessibilityRole="button" disabled={!options.includes(selectedTime)}
              onPress={() => { onChange(selectedTime); setVisible(false); }}
              style={[styles.confirm, !options.includes(selectedTime) && styles.confirmDisabled]}>
              <Text style={styles.confirmText}>Pilih jam</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setVisible(false)} style={styles.cancel}>
              <Text style={styles.cancelText}>Batal</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.sm },
  label: { color: colors.text, fontSize: typography.secondary, fontWeight: fontWeights.bold },
  input: {
    minHeight: 50, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md,
    backgroundColor: colors.background, paddingHorizontal: spacing.md, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'space-between',
  },
  value: { color: colors.text, fontSize: typography.bodyLarge },
  placeholder: { color: colors.textMuted, fontSize: typography.bodyLarge },
  clockIcon: { color: colors.primary, fontSize: 22 },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.75 },
  modalRoot: { flex: 1, justifyContent: 'center', padding: spacing.lg },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.overlay },
  modalCard: {
    maxHeight: '78%', backgroundColor: colors.surface, borderRadius: radius.xl,
    padding: spacing.xl, gap: spacing.md, shadowColor: '#000', shadowOpacity: 0.16,
    shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 8,
  },
  eyebrow: { color: colors.primary, fontSize: 10, fontWeight: fontWeights.bold, letterSpacing: 1.2 },
  modalTitle: { color: colors.text, fontSize: 32, fontWeight: fontWeights.bold, textAlign: 'center' },
  pickers: { flexDirection: 'row', gap: spacing.md },
  column: { flex: 1, alignItems: 'center', gap: spacing.sm },
  columnLabel: { color: colors.textMuted, fontSize: typography.caption, fontWeight: fontWeights.bold },
  list: { height: 260, width: '100%' },
  option: {
    minHeight: 42, marginBottom: spacing.xs, borderRadius: radius.md,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background,
  },
  selected: { backgroundColor: colors.primary },
  optionText: { color: colors.text, fontSize: typography.bodyLarge, fontWeight: fontWeights.semibold },
  selectedText: { color: colors.white },
  empty: { color: colors.textMuted, textAlign: 'center', paddingVertical: spacing.xl },
  confirm: { minHeight: 46, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  confirmDisabled: { opacity: 0.45 },
  confirmText: { color: colors.white, fontWeight: fontWeights.bold, fontSize: typography.body },
  cancel: { minHeight: 42, borderRadius: radius.md, backgroundColor: colors.successSoft, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: colors.text, fontWeight: fontWeights.bold, fontSize: typography.body },
});
