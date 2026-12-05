import { memo, useRef } from 'react';
import { TouchableOpacity, View, StyleSheet, type ViewStyle } from 'react-native';
import dayjs from 'dayjs';
import { SquareCheck } from 'lucide-react-native';
import { useTheme } from 'expo-router';
import { Typography } from '@/ui/components';
import type { CalendarEvent } from '@/types';
import type { GridEvent } from '../utils/toGridEvents';
import { contrastFor, fadeColor, fadedInk } from '../utils/eventInk';
import { eventAppearance } from '../utils/eventAppearance';
import { TentativeStripes } from './TentativeStripes';
import { useTimeFormat } from '@/hooks/useTimeFormat';
import { useMinutePast } from '../hooks/useMinuteClock';
import { LONG_PRESS_MS } from '../constants';

const MIN_TWO_LINE_TITLE_WIDTH = 72;

interface Props {
  event: GridEvent;
  top: string;
  height: string;
  leftPct: number;
  widthPct: number;
  zIndex: number;
  hourRowHeight: number;
  columnWidth?: number;
  dimmed?: boolean;
  ownAddress?: string;
  onPress: (event: GridEvent) => void;
}

function TimeGridEventImpl({ event, top, height, leftPct, widthPct, zIndex, hourRowHeight, columnWidth, dimmed, ownAddress, onPress }: Props) {
  const { colors } = useTheme();
  const past = useMinutePast(event._event);
  const scale = Math.min(Math.max((hourRowHeight - 30) / 170, 0), 1);
  const titleSize = Math.round(11 + scale * 4);
  const timeSize = Math.round(9 + scale * 2);
  const pad = Math.round(2 + scale * 4);
  const appearance = eventAppearance(event._event, ownAddress);
  const faded = past || appearance.struck;
  const color = faded ? fadeColor(event.color, colors.background) : event.color;
  const ink = appearance.outlined
    ? { text: colors.text, subtext: colors.textSecondary, border: color }
    : faded ? fadedInk(color, colors.background) : contrastFor(color);
  const { formatTime } = useTimeFormat();
  const durationMin = dayjs(event.end).diff(event.start, 'minute');
  const eventWidth = columnWidth === undefined ? Infinity : (columnWidth * widthPct) / 100;
  const titleLines = eventWidth < MIN_TWO_LINE_TITLE_WIDTH ? 1 : 2;
  const isTask = !!event._event.isTask;
  const taskDone = !!event._event.taskCompleted;
  const struck = taskDone || appearance.struck;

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
          {
            flex: 1,
            marginRight: 3,
            backgroundColor: appearance.outlined ? colors.background : color,
            borderColor: ink.border,
            borderLeftWidth: appearance.outlined ? 4 : 1,
            paddingLeft: leftPct > 0 ? 2 : 3,
            paddingRight: 3,
            paddingVertical: Math.max(pad - 1, 1),
          },
        ]}
      >
        {appearance.tentative && <TentativeStripes color={ink.text} />}
        <View style={styles.cardRow}>
          {isTask && taskDone && (
            <SquareCheck size={Math.max(13, titleSize + 1)} color={ink.text} />
          )}
          <View style={styles.cardText}>
            {durationMin < 30 ? (
              <Typography variant="body2" weight="600" color={ink.text} style={[{ fontSize: titleSize, lineHeight: Math.round(titleSize * 1.25) }, struck && styles.doneText]} numberOfLines={1} ellipsizeMode="tail">
                {event.title}
              </Typography>
            ) : (
              <>
                <Typography variant="body2" weight="600" color={ink.text} style={[{ fontSize: titleSize, lineHeight: Math.round(titleSize * 1.25) }, struck && styles.doneText]} numberOfLines={titleLines} ellipsizeMode="tail">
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
});
