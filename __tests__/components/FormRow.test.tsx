import { Text } from 'react-native';
import { render } from '@testing-library/react-native';

import { FormRow } from '@/features/event/components/FormRow';

import { ThemeWrapper } from '../helpers/theme';

describe('FormRow', () => {
  it('reads its label, value and state, and shows its settings once open', () => {
    const row = (expanded: boolean) => (
      <FormRow testID="row" label="Repeat" value="Every day" expanded={expanded} onPress={jest.fn()}><Text>settings</Text></FormRow>
    );
    const { getByRole, queryByText, getByText, rerender } = render(row(false), { wrapper: ThemeWrapper });
    expect(getByRole('button', { name: 'Repeat, Every day', expanded: false })).toBeTruthy();
    expect(queryByText('settings')).toBeNull();
    rerender(row(true));
    expect(getByRole('button', { name: 'Repeat, Every day', expanded: true })).toBeTruthy();
    expect(getByText('settings')).toBeTruthy();
  });

  it('is not a button without an action', () => {
    expect(render(<FormRow label="All day" />, { wrapper: ThemeWrapper }).queryByRole('button')).toBeNull();
  });
});
