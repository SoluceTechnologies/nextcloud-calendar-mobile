import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

const FADE_HEIGHT = 28;

export function GridBottomFade({ color }: { color: string }) {
  return (
    <View testID="grid-bottom-fade" pointerEvents="none" style={styles.fade}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="gridBottomFade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={color} stopOpacity={0} />
            <Stop offset="0.5" stopColor={color} stopOpacity={0.3} />
            <Stop offset="1" stopColor={color} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#gridBottomFade)" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  fade: { height: FADE_HEIGHT, marginTop: -FADE_HEIGHT },
});
