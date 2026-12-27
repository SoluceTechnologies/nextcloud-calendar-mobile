import {LANGUAGES, SUPPORTED, isSupported, getInitialLanguage, getNativePickerLocale} from '../../src/utils/i18n';

const mockGetLocales = jest.fn();
jest.mock('expo-localization', () => ({
    getLocales: () => mockGetLocales(),
}));

describe('languages catalog', () => {
    it('exposes the supported language codes', () => {
        expect(SUPPORTED).toEqual(['en', 'fr', 'de', 'es', 'ru', 'it', 'pt', 'lb', 'nl', 'oc', 'da', 'ja', 'uk']);
        expect(LANGUAGES.map((l) => l.code)).toEqual(['en', 'fr', 'de', 'es', 'ru', 'it', 'pt', 'lb', 'nl', 'oc', 'da', 'ja', 'uk']);
    });

    it('every language has a non-empty native label', () => {
        for (const l of LANGUAGES) expect(l.label.length).toBeGreaterThan(0);
    });

    it('isSupported guards unknown and empty codes', () => {
        expect(isSupported('fr')).toBe(true);
        expect(isSupported('pt')).toBe(true);
        expect(isSupported('ja')).toBe(true);
        expect(isSupported('zz')).toBe(false);
        expect(isSupported(null)).toBe(false);
        expect(isSupported(undefined)).toBe(false);
    });

    it('getInitialLanguage returns the device locale when supported', () => {
        mockGetLocales.mockReturnValue([{languageCode: 'de'}]);
        expect(getInitialLanguage()).toBe('de');
        mockGetLocales.mockReturnValue([{languageCode: 'ja'}]);
        expect(getInitialLanguage()).toBe('ja');
    });

    it('getInitialLanguage falls back to en for unsupported locales', () => {
        mockGetLocales.mockReturnValue([{languageCode: 'zz'}]);
        expect(getInitialLanguage()).toBe('en');
    });

    it('getInitialLanguage falls back to en when no locale is reported', () => {
        mockGetLocales.mockReturnValue([]);
        expect(getInitialLanguage()).toBe('en');
    });

    it('getNativePickerLocale combines the app language with the device region', () => {
        mockGetLocales.mockReturnValue([{languageCode: 'en', regionCode: 'US'}]);
        expect(getNativePickerLocale('de')).toBe('de-US');
    });

    it('getNativePickerLocale falls back to the language default region', () => {
        mockGetLocales.mockReturnValue([{languageCode: 'en', regionCode: null}]);
        expect(getNativePickerLocale('de')).toBe('de-DE');
        expect(getNativePickerLocale('pt')).toBe('pt-PT');
        expect(getNativePickerLocale('ja')).toBe('ja-JP');
    });

    it('getNativePickerLocale falls back to the language region when no locale is reported', () => {
        mockGetLocales.mockReturnValue([]);
        expect(getNativePickerLocale('fr')).toBe('fr-FR');
    });
});
