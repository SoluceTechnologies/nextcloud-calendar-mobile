import { memo, useRef } from 'react';
import { TouchableOpacity, View, StyleSheet, type ViewStyle } from 'react-native';
import dayjs from 'dayjs';
import { HelpCircle, SquareCheck } from 'lucide-react-native';
import { Typography } from '@/ui/components';
import type { CalendarEvent } from '@/types';
import type { GridEvent } from '../utils/toGridEvents';
import { contrastFor } from '../utils/eventInk';
import { useTimeFormat } from '@/hooks/useTimeFormat';
import { LONG_PRESS_MS } from '../constants';

interface Props {
  event: GridEvent;
  top: string;
  height: string;
  leftPct: number;
  widthPct: number;
  zIndex: number;
  hourRowHeight: number;
  dimmed?: boolean;
  onPress: (event: GridEvent) => void;
}

function TimeGridEventImpl({ event, top, height, leftPct, widthPct, zIndex, hourRowHeight, dimmed, onPress }: Props) {
  const scale = Math.min(Math.max((hourRowHeight - 30) / 170, 0), 1);
  const titleSize = Math.round(11 + scale * 4);
  const timeSize = Math.round(9 + scale * 2);
  const pad = Math.round(2 + scale * 4);
  const color = event.color;
  const ink = contrastFor(color);
  const { formatTime } = useTimeFormat();
  const durationMin = dayjs(event.end).diff(event.start, 'minute');
  const isTask = !!event._event.isTask;
  const taskDone = !!event._event.taskCompleted;

  const pressedAt = useRef(0);

  const positionStyle: ViewStyle = {
    position: 'absolute',
    top: top as ViewStyle['top'],
    height: height as ViewStyle['height'],
    marginTop: 2,
    zIndex,
    left: `${leftPct}%` as ViewStyle['left'],
    width: `${widthPct}%` as ViewStyle['width'],
    opacity: dimmed ? 0.35 : taskDone ? 0.55 : 1,
  };

  return (
    <TouchableOpacity
      testID={`event-box-${event._event.uid}`}
      onPressIn={() => { pressedAt.current = Date.now(); }}
      onPress={() => {
        if (Date.now() - pressedAt.current < LONG_PRESS_MS) onPress(event);
      }}
      style={positionStyle}
    >
      {/* The background/border box, inset from the touch target's right edge by
          marginRight so neighbouring events keep a visible 3px gap — width-based
          sizing (unlike the old right-anchored box) paints to the touch target's
          full width otherwise. */}
      <View
        testID={`event-card-${event._event.uid}`}
        style={[
          styles.card,
          event.isPending && styles.cardPending,
          {
            flex: 1,
            marginRight: 3,
            backgroundColor: color,
            borderColor: ink.border,
            paddingLeft: leftPct > 0 ? 2 : 3,
            paddingRight: 3,
            paddingVertical: Math.max(pad - 1, 1),
          },
        ]}
      >
        {event.isPending && (
          <View style={styles.pendingBadge} pointerEvents="none">
            <HelpCircle size={Math.max(12, titleSize - 2)} color={ink.text} />
          </View>
        )}
        <View style={styles.cardRow}>
          {isTask && taskDone && (
            <SquareCheck size={Math.max(13, titleSize + 1)} color={ink.text} />
          )}
          <View style={styles.cardText}>
            {durationMin < 30 ? (
              <Typography variant="body2" weight="600" color={ink.text} style={[{ fontSize: titleSize, lineHeight: Math.round(titleSize * 1.25) }, taskDone && styles.doneText]} numberOfLines={1}>
                {event.title}
              </Typography>
            ) : (
              <>
                <Typography variant="body2" weight="600" color={ink.text} style={[{ fontSize: titleSize, lineHeight: Math.round(titleSize * 1.25) }, taskDone && styles.doneText]} numberOfLines={2}>
                  {event.title}
                </Typography>
                <Typography color={ink.subtext} weight="400" style={{ fontSize: timeSize, lineHeight: Math.round(timeSize * 1.25) }} numberOfLines={1}>
                  {formatTime(event.start)}–{formatTime(event.end)}
                </Typography>
              </>
            )}
          </View>
        </View>
      </View>
    </TouchableOpacity>
  );
}

export const TimeGridEvent = memo(TimeGridEventImpl);

const styles = StyleSheet.create({
  card: {
    borderRadius: 6,
    borderWidth: 1,
    overflow: 'hidden',
  },
  cardRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 3 },
  cardText: { flex: 1 },
  doneText: { textDecorationLine: 'line-through' },
  cardPending: {
    borderStyle: 'dotted',
    borderWidth: 2,
    opacity: 0.75,
  },
  pendingBadge: {
    position: 'absolute',
    top: 2,
    right: 2,
  },
});
