import { StyleSheet, TextInput, View } from 'react-native';

import { Text } from '../../../components/Text';
import { colors, fontWeights, radius, spacing, typography } from '../theme';

type TimeInputFieldProps = {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  disabled?: boolean;
};

export function TimeInputField({
  label,
  value,
  onChangeText,
  disabled = false,
}: TimeInputFieldProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder="HH:MM"
        placeholderTextColor={colors.textMuted}
        editable={!disabled}
        maxLength={5}
        keyboardType="numbers-and-punctuation"
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, disabled && styles.disabled]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.sm },
  label: {
    color: colors.text,
    fontSize: typography.secondary,
    fontWeight: fontWeights.bold,
  },
  input: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.md,
    color: colors.text,
    fontSize: typography.bodyLarge,
  },
  disabled: { opacity: 0.5 },
});
