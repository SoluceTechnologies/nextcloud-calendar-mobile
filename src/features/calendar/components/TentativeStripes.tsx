import { useId } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Defs, Path, Pattern, Rect } from 'react-native-svg';

const STRIPE_SPACING = 8;

export function TentativeStripes({ color }: { color: string }) {
  const patternId = `tentative${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <Svg testID="tentative-stripes" pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Defs>
        <Pattern id={patternId} width={STRIPE_SPACING} height={STRIPE_SPACING} patternUnits="userSpaceOnUse">
          <Path
            d={`M0,${STRIPE_SPACING} L${STRIPE_SPACING},0 M-2,2 L2,-2 M${STRIPE_SPACING - 2},${STRIPE_SPACING + 2} L${STRIPE_SPACING + 2},${STRIPE_SPACING - 2}`}
            stroke={color}
            strokeOpacity={0.3}
            strokeWidth={2}
          />
        </Pattern>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${patternId})`} />
    </Svg>
  );
}
