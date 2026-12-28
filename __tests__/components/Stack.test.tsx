import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { render } from '@testing-library/react-native';

import { Stack } from '@/ui/components';

import { ThemeWrapper } from '../helpers/theme';

function styleOf(props: Partial<React.ComponentProps<typeof Stack>>) {
  const { getByTestId } = render(<Stack testID="stack" {...props}><Text>content</Text></Stack>, { wrapper: ThemeWrapper });
  return StyleSheet.flatten(getByTestId('stack').props.style);
}

describe('Stack', () => {
  it('centers the items of a row vertically', () => {
    expect(styleOf({ direction: 'horizontal', vAlign: 'center' }).alignItems).toBe('center');
  });

  it('keeps its other defaults', () => {
    expect(styleOf({ direction: 'horizontal' }).alignItems).toBe('flex-start');
    expect(styleOf({ vAlign: 'center' }).alignItems).toBe('stretch');
  });
});
