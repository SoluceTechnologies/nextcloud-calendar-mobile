import { act, renderHook } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { useLeaveConfirmation } from '@/features/event/hooks/useLeaveConfirmation';

const mockDispatch = jest.fn();
let mockPrevented = false;
let mockFocused = true;
let mockLeave: (event: { data: { action: unknown } }) => void = () => undefined;
jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), useNavigation: () => ({ dispatch: mockDispatch, isFocused: () => mockFocused }) }));
jest.mock('expo-router/react-navigation', () => ({
  usePreventRemove: (prevented: boolean, callback: typeof mockLeave) => { mockPrevented = prevented; mockLeave = callback; },
}));

const action = { type: 'GO_BACK' };

describe('useLeaveConfirmation', () => {
  let alert: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    mockFocused = true;
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });

  it('lets an unchanged form close', () => {
    renderHook(() => useLeaveConfirmation());
    expect(mockPrevented).toBe(false);
  });

  it('asks before losing changes, and leaves only when they are discarded', () => {
    const { result } = renderHook(() => useLeaveConfirmation());
    act(() => result.current.setDirty(true));
    expect(mockPrevented).toBe(true);
    mockLeave({ data: { action } });
    expect(mockDispatch).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0][2];
    expect(buttons.map(({ style }: { style: string }) => style)).toEqual(['cancel', 'destructive']);
    buttons[1].onPress();
    expect(mockDispatch).toHaveBeenCalledWith(action);
  });

  it('leaves without a question after a successful save', () => {
    const { result } = renderHook(() => useLeaveConfirmation());
    act(() => result.current.setDirty(true));
    const leave = jest.fn(() => mockLeave({ data: { action } }));
    act(() => result.current.leaveAfterSave(leave));
    expect(leave).toHaveBeenCalledTimes(1);
    expect(alert).not.toHaveBeenCalled();
    expect(mockDispatch).toHaveBeenCalledWith(action);
  });

  it('does not close a second page when the save ends while the question is open', () => {
    const { result } = renderHook(() => useLeaveConfirmation());
    act(() => result.current.setDirty(true));
    mockLeave({ data: { action } });
    act(() => result.current.leaveAfterSave(jest.fn()));
    alert.mock.calls[0][2][1].onPress();
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it('does not close another page when the form was left before the save ended', () => {
    const { result } = renderHook(() => useLeaveConfirmation());
    mockFocused = false;
    const leave = jest.fn();
    act(() => result.current.leaveAfterSave(leave));
    expect(leave).not.toHaveBeenCalled();
  });

  it('goes back one step instead of closing the page', () => {
    const stepBack = jest.fn();
    const { result } = renderHook(() => useLeaveConfirmation(stepBack));
    expect(mockPrevented).toBe(true);
    mockLeave({ data: { action } });
    expect(stepBack).toHaveBeenCalledTimes(1);
    act(() => result.current.setDirty(true));
    mockLeave({ data: { action } });
    expect(stepBack).toHaveBeenCalledTimes(1);
    alert.mock.calls[0][2][1].onPress();
    expect(stepBack).toHaveBeenCalledTimes(2);
    expect(mockDispatch).not.toHaveBeenCalled();
    act(() => result.current.leaveAfterSave(() => mockLeave({ data: { action } })));
    expect(mockDispatch).toHaveBeenCalledWith(action);
  });
});
