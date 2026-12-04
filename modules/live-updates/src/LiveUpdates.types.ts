export interface PermissionResponse {
  status: 'granted' | 'denied' | 'undetermined';
  granted: boolean;
  canAskAgain: boolean;
  expires: 'never' | number;
}

export interface LiveUpdateEvent {
  title: string;
  textTemplate: string;
  shortTemplate: string;
  hourUnit: string;
  minuteUnit: string;
  shortHourUnit?: string;
  shortMinuteUnit?: string;
  appendMinute?: boolean;
  location: string;
  attendees: string[];
  startMs: number;
  endMs: number;
  color?: number;
}
