import { contrastFor, fadeColor, fadedInk } from '@/features/calendar/utils/eventInk';

describe('fadeColor', () => {
  it('mixes the colour 35% toward the background', () => {
    expect(fadeColor('#0082c9', '#ffffff')).toBe('#59aedc');
    expect(fadeColor('#0082c9', '#121212')).toBe('#065b89');
  });
});

describe('fadedInk', () => {
  it('keeps white text white over a light background', () => {
    const ink = fadedInk(fadeColor('#0082c9', '#ffffff'), '#ffffff');
    expect(ink.text).toBe('#ffffff');
    expect(ink.subtext).toBe('#ffffffd9');
  });

  it('pulls the text toward a dark background so the event recedes', () => {
    const fill = fadeColor('#0082c9', '#121212');
    expect(contrastFor(fill).text).toBe('#ffffff');
    const ink = fadedInk(fill, '#121212');
    expect(ink.text).toBe('#acacac');
    expect(ink.subtext).toBe('#acacacd9');
  });

  it('greys the dark text of a pale event over a light background', () => {
    expect(fadedInk(fadeColor('#ffe066', '#ffffff'), '#ffffff').text).toBe('#6b6b6d');
  });
});
