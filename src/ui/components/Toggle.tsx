import React from 'react';
import { Switch, SwitchProps } from 'react-native';
import { useTheme } from 'expo-router';


function Toggle({ value, onValueChange, disabled, ...rest }: SwitchProps) {
  const { colors } = useTheme();
  const offColor = `${colors.textTertiary}66`;
  return (
    <Switch
      {...rest}
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      trackColor={{ false: offColor, true: colors.primary }}
      thumbColor="#ffffff"
      ios_backgroundColor={offColor}
    />
  );
}

export default React.memo(Toggle);
