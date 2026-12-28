import { cloneElement, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { useTheme } from 'expo-router';
import { ChevronDown, ChevronUp } from 'lucide-react-native';

import { AnimatedPressable, Icon, Typography } from '@/ui/components';

const ICON_SIZE = 20;

type FormIcon = ReactElement<{ color?: string }>;

interface FormRowProps {
  icon?: FormIcon;
  label: string;
  value?: string;
  trailing?: ReactNode;
  onPress?: () => void;
  expanded?: boolean;
  opensMenu?: boolean;
  disabled?: boolean;
  hint?: string;
  error?: string;
  testID?: string;
  children?: ReactNode;
}

function RowIcon({ icon }: { icon?: FormIcon }) {
  const { colors } = useTheme();
  if (!icon) return <View style={styles.icon} />;
  const tinted = cloneElement(icon, { color: icon.props.color ?? colors.textSecondary });
  return <View style={styles.icon}><Icon size={ICON_SIZE}>{tinted}</Icon></View>;
}

export function FormRow({
  icon, label, value, trailing, onPress, expanded, opensMenu, disabled, hint, error, testID, children,
}: FormRowProps) {
  const { colors } = useTheme();
  const Chevron = expanded ? ChevronUp : ChevronDown;

  const row = (
    <View style={[styles.row, disabled && styles.disabled]}>
      <RowIcon icon={icon} />
      <View style={trailing && !value ? styles.keptLabel : styles.texts}>
        <Typography variant="body1">{label}</Typography>
        {value ? <Typography variant="caption" color={colors.textSecondary}>{value}</Typography> : null}
      </View>
      {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
      {(opensMenu || onPress) && !disabled ? <Chevron size={ICON_SIZE} color={colors.textTertiary} /> : null}
    </View>
  );

  return (
    <View>
      {onPress ? (
        <AnimatedPressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={value ? `${label}, ${value}` : label}
          accessibilityState={{ expanded, disabled }}
          disabled={disabled}
          scaleTo={0.99}
          onPress={onPress}
        >
          {row}
        </AnimatedPressable>
      ) : row}
      {hint ? <Typography variant="caption" color={colors.textSecondary} style={styles.below}>{hint}</Typography> : null}
      {error ? (
        <Typography
          testID={testID ? `${testID}-error` : undefined}
          variant="caption"
          color="danger"
          accessibilityLiveRegion="polite"
          style={styles.below}
        >
          {error}
        </Typography>
      ) : null}
      {expanded && children ? <View style={styles.content}>{children}</View> : null}
    </View>
  );
}

interface FormTextRowProps extends TextInputProps {
  icon: FormIcon;
  label: string;
}

export function FormTextRow({ icon, label, style, ...input }: FormTextRowProps) {
  const { colors } = useTheme();
  return (
    <View style={[styles.row, styles.textRow]}>
      <View style={input.multiline ? styles.topIcon : undefined}><RowIcon icon={icon} /></View>
      <TextInput
        placeholder={label}
        accessibilityLabel={label}
        placeholderTextColor={colors.textSecondary}
        numberOfLines={input.multiline ? undefined : 1}
        {...input}
        style={[styles.input, { color: colors.text }, style]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 52, paddingHorizontal: 16, paddingVertical: 10 },
  textRow: { paddingVertical: 4 },
  disabled: { opacity: 0.5 },
  icon: { width: ICON_SIZE, alignItems: 'center' },
  topIcon: { alignSelf: 'flex-start', paddingTop: 13 },
  texts: { flex: 1, gap: 2 },
  keptLabel: { flexShrink: 0, maxWidth: '60%' },
  trailing: { flexShrink: 1, marginLeft: 'auto' },
  below: { paddingHorizontal: 16, paddingLeft: 50, paddingBottom: 10 },
  content: { paddingHorizontal: 16, paddingBottom: 16, gap: 12 },
  input: { flex: 1, fontSize: 16, paddingHorizontal: 0, paddingVertical: 12 },
});
