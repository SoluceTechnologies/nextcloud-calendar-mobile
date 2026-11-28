import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

const FADE_LENGTH = 64;

export function GridBottomFade({ color, gridBottomGap }: { color: string; gridBottomGap: number }) {
  const height = gridBottomGap + FADE_LENGTH;
  const opaqueFrom = FADE_LENGTH / height;
  return (
    <View testID="grid-bottom-fade" pointerEvents="none" style={[styles.fade, { height }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="gridBottomFade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={color} stopOpacity={0} />
            <Stop offset={opaqueFrom * 0.6} stopColor={color} stopOpacity={0.6} />
            <Stop offset={opaqueFrom} stopColor={color} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#gridBottomFade)" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
