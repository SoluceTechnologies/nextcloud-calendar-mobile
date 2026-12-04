import { buildMapHtml } from '@/features/map/utils/mapHtml';

const base = {
    lat: 48.8566,
    lon: 2.3522,
    zoom: 15,
    interactive: true,
    label: 'Eiffel Tower',
    isDark: false,
    markerColor: '#0082c9',
    backgroundColor: '#ffffff',
    showChrome: true,
};

function extractEmbeddedJson(html: string): string {
    const start = html.indexOf('var data = ');
    expect(start).toBeGreaterThan(-1);
    const rest = html.slice(start + 'var data = '.length);
    const end = rest.indexOf(';');
    return rest.slice(0, end);
}

describe('buildMapHtml injection hardening', () => {
    it('does not let a label break out of the embedded JSON script block', () => {
        const hostile = '</script><script>alert(1)</script>';
        const html = buildMapHtml({ ...base, label: hostile });
        const embed = extractEmbeddedJson(html);
        expect(embed).not.toContain('</script');
        // Semantic integrity: the label round-trips through the embed verbatim.
        expect(JSON.parse(embed).label).toBe(hostile);
    });

    it('escapes HTML in the chrome bar title', () => {
        const hostile = '<img src=x onerror=alert(1)>';
        const html = buildMapHtml({ ...base, label: hostile });
        expect(html).not.toContain('class="chrome-bar-title"><img');
        expect(html).toContain('chrome-bar-title">&lt;img src=x onerror=alert(1)&gt;');
    });

    it('produces the same number of script close tags as a benign render', () => {
        const benign = buildMapHtml(base);
        const hostile = buildMapHtml({ ...base, label: '</script>'.repeat(5) });
        const count = (s: string) => (s.match(/<\/script/gi) ?? []).length;
        expect(count(hostile)).toBe(count(benign));
    });

    it('ships a restrictive Content-Security-Policy', () => {
        const html = buildMapHtml(base);
        expect(html).toMatch(/http-equiv="Content-Security-Policy"/);
        expect(html).toMatch(/default-src 'none'/);
    });

    it('escapes ampersands and quotes in aria labels', () => {
        const html = buildMapHtml({ ...base, closeLabel: '"><script>alert(1)</script>' });
        expect(html).not.toContain('aria-label=""><script>');
    });

    it('round-trips ordinary unicode labels intact', () => {
        const label = 'Café —  "quoted" <em>';
        const html = buildMapHtml({ ...base, label });
        expect(JSON.parse(extractEmbeddedJson(html)).label).toBe(label);
    });
});
