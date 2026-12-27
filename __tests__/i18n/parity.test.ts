import en from '../../src/locales/en.json';
import fr from '../../src/locales/fr.json';
import de from '../../src/locales/de.json';
import es from '../../src/locales/es.json';
import itLocale from '../../src/locales/it.json';
import ru from '../../src/locales/ru.json';
import da from '../../src/locales/da.json';
import lb from '../../src/locales/lb.json';
import ja from '../../src/locales/ja.json';
import uk from '../../src/locales/uk.json';

function keyPaths(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) => {
    const path = prefix ? `${prefix}.${k}` : k;
    return v && typeof v === 'object' && !Array.isArray(v)
      ? keyPaths(v as Record<string, unknown>, path)
      : [path];
  });
}

describe('locale parity', () => {
  const base = keyPaths(en).sort();
  const isExtraPluralForm = (path: string) =>
    /_(few|many)$/.test(path) && base.includes(path.replace(/_(few|many)$/, '_other'));

  it.each([
    ['fr', fr],
    ['de', de],
    ['es', es],
    ['it', itLocale],
    ['ru', ru],
    ['da', da],
    ['lb', lb],
    ['ja', ja],
    ['uk', uk],
  ])('%s has exactly the same keys as en', (_name, locale) => {
    const localePaths = keyPaths(locale as Record<string, unknown>)
      .filter((path) => !isExtraPluralForm(path));
    expect(localePaths.sort()).toEqual(base);
  });
});
