import { memo, useMemo } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { useTheme } from 'expo-router';
import dayjs from 'dayjs';
import { SquareCheck } from 'lucide-react-native';
import { useSettingsStore } from '@/stores/settingsStore';
import type { CalendarEvent } from '@/types';
import {
  ALL_DAY_CHIP_GAP,
  ALL_DAY_CHIP_HEIGHT,
  allDayEventsForDay,
  allDayRowHeight,
  dayKey,
} from '../utils/grid';
import { contrastFor, fadeColor } from '../utils/eventInk';
import { eventAppearance, isPastEvent } from '../utils/eventAppearance';
import { useOwnAddress } from '../hooks/useOwnAddress';
import { TentativeStripes } from './TentativeStripes';

interface Props {
  dates: Date[];
  now: Date;
  allDayEvents: CalendarEvent[];
  onPressEvent: (event: CalendarEvent) => void;
}

function TimeGridHeaderImpl({ dates, now, allDayEvents, onPressEvent }: Props) {
  const theme = useTheme();
  const language = useSettingsStore((s) => s.language);
  const ownAddress = useOwnAddress();
  const nowTime = now.getTime();

  const { sectionHeight, byDate } = useMemo(
    () => ({
      sectionHeight: allDayRowHeight(dates, allDayEvents),
      byDate: dates.map((d) => allDayEventsForDay(d, allDayEvents)),
    }),
    [dates, allDayEvents]
  );

  return (
    <View style={{ flexDirection: 'row', flex: 1 }}>
      {dates.map((date, i) => {
        const isHighlight = dayjs(now).isSame(date, 'day');
        return (
          <View key={dayKey(date)} style={{ flex: 1, paddingTop: 8 }}>
            <View style={{ height: 56, justifyContent: 'space-between' }}>
              <Text
                style={{
                  textAlign: 'center', fontSize: 13, fontWeight: '600', textTransform: 'capitalize',
                  color: isHighlight ? theme.colors.primary : theme.colors.textSecondary,
                }}
              >
                {dayjs(date).locale(language).format('ddd')}
              </Text>
              <View
                testID={isHighlight ? `day-highlight-${dayKey(date)}` : undefined}
                style={[
                  { alignSelf: 'center', alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
                  isHighlight && {
                    width: 36, height: 36, borderRadius: 18,
                    backgroundColor: theme.colors.primary, marginBottom: 0,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  allowFontScaling={false}
                  style={{ fontSize: 20, textAlign: 'center', color: isHighlight ? '#fff' : theme.colors.text }}
                >
                  {dayjs(date).format('D')}
                </Text>
              </View>
            </View>

            {byDate[i].length > 0 && (
              <View style={{ borderLeftWidth: 1, borderLeftColor: theme.colors.border, height: sectionHeight }}>
                {byDate[i].map((event, chipIndex) => {
                  const appearance = eventAppearance(event, ownAddress);
                  const faded = isPastEvent(event, nowTime) || appearance.struck;
                  const color = faded ? fadeColor(event.color, theme.colors.background) : event.color;
                  const chipText = appearance.outlined ? theme.colors.text : faded ? contrastFor(color).text : '#fff';
                  return (
                    <TouchableOpacity
                      key={`${event.uid}-${event.dtstart.getTime()}-${chipIndex}`}
                      style={{
                        backgroundColor: appearance.outlined ? theme.colors.background : color,
                        borderColor: color,
                        borderWidth: appearance.outlined ? 1 : 0,
                        borderLeftWidth: appearance.outlined ? 3 : 0,
                        overflow: 'hidden',
                        borderRadius: 2,
                        paddingHorizontal: 4,
                        height: ALL_DAY_CHIP_HEIGHT,
                        justifyContent: 'center',
                        marginTop: ALL_DAY_CHIP_GAP,
                        marginHorizontal: 2,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 3,
                        opacity: event.taskCompleted ? 0.55 : 1,
                      }}
                      onPress={() => onPressEvent(event)}
                    >
                      {appearance.tentative && <TentativeStripes color={chipText} />}
                      {event.isTask && event.taskCompleted && (
                        <SquareCheck size={13} color={chipText} />
                      )}
                      <Text
                        style={{
                          fontSize: 12, lineHeight: 14, color: chipText, flexShrink: 1,
                          textDecorationLine: event.taskCompleted || appearance.struck ? 'line-through' : 'none',
                        }}
                        numberOfLines={1}
                        allowFontScaling={false}
                      >
                        {event.summary}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

export const TimeGridHeader = memo(TimeGridHeaderImpl);
