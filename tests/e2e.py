"""End-to-end tests on a fake eBay page (never contacts eBay). Each site uses its own language and date order."""
import asyncio, contextlib, json, pathlib, re, shutil, sys, tempfile
from urllib.parse import urlparse, parse_qs
from playwright.async_api import async_playwright
root = pathlib.Path(__file__).resolve().parent.parent
FR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']
EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
DE = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sept.', 'Okt.', 'Nov.', 'Dez.']
def words(host, y, m):
    """Title and period of a statement, as this site could write them."""
    if host == 'www.ebay.com': return f'Statement for {EN[m-1]} {y}', f'{EN[m-1]} 1, {y} - {EN[m-1]} 28, {y}'
    if host == 'www.ebay.de': return f'Abrechnung {DE[m-1]} {y}', f'1. {DE[m-1]} {y} - 28. {DE[m-1]} {y}'
    return f'Relevé du {FR[m-1]} {y}', f'01 {FR[m-1]} {y} - 28 {FR[m-1]} {y}'

class Fake:
    def __init__(s, mode='ok'):
        s.mode, s.ready, s.asked, s.max_wait, s.log = mode, set(), {}, 0, []
        s.months, s.account = [], 'id-'
        y, m = 2026, 11
        for i in range(61):
            s.months.append((y, m)); m -= 1
            if m == 0: y, m = y - 1, 12
        s.ready = {f'id-{i}' for i in range(4)}
    def page(s, off, host):
        for k in list(s.asked) if s.mode != 'hold' else []:          # hold: statements stay in preparation
            s.asked[k] -= 1
            if s.asked[k] <= 0 and not (s.mode == 'late' and k == 'id-7'): s.ready.add(k); del s.asked[k]
        rows = []
        for i, (y, m) in list(enumerate(s.months))[off:off + 30]:
            rid, (title, period) = f'{s.account}{i}', words(host, y, m)
            def o(f, a, st): return {'disabled': rid in s.asked and f != 'DOWNLOAD_SUMMARY_STATEMENT', 'fieldId': f, 'paramValue': f, 'action': {'name': a, 'params': {'filename': f'{title}.pdf', 'q': 'statement', 'reportId': rid, 'statementType': st}}}
            txt = lambda h, v: {'headerId': h, 'label': {'textSpans': [{'text': v}]}}
            rows.append([txt('documentName', title), txt('dateRange', period), {'headerId': 'options', 'dataItems': [{'contextMenu': {'menuOptions': [
                o('DOWNLOAD_SUMMARY_STATEMENT', 'DOWNLOAD_SUMMARY_STATEMENT', 'SUMMARY_STATEMENT'),
                o('DOWNLOAD_FULL_STATEMENT', ('DOWNLOAD' if rid in s.ready else 'REQUEST') + '_FULL_STATEMENT', 'FULL_STATEMENT')]}}]}])
        if not rows: return {'modules': {'notification': {}}}        # past the end, eBay sends no list at all
        # Like the real eBay: the page before the last announces the total (61), not the real next offset (60)
        pag = {'next': {'action': {'params': {'limit': '30', 'offset': str(off + 30 if off + 60 < 61 else 61), 'q': 'statement'}}}} if off + 30 < 61 else {}
        if s.mode == 'unreadable' and off == 30: return {'modules': {'banner': {'text': 'private'}}}
        if s.mode == 'repeat' and off == 30: rows = s.first
        if s.mode == 'no-id' and off == 60: rows[-1][2] = {'headerId': 'options'}
        if off == 0: s.first = rows
        return {'modules': {'reportDataRows': rows, 'paginationModel': pag}}
    async def handle(s, route):
        u = urlparse(route.request.url); q = {k: v[0] for k, v in parse_qs(u.query).items()}
        J = lambda d: route.fulfill(status=200, content_type='application/json', body=json.dumps(d))
        if u.path == '/mes/other': return await route.fulfill(status=200, content_type='text/html', body='<h1>Another page</h1>')
        if u.path == '/mes/transaction-reports': return await route.fulfill(status=200, content_type='text/html', body='<!doctype html><html lang=fr><meta charset=utf-8><title>Test</title><h1>Fake test page</h1>')
        if not u.path.startswith('/mes/ajax'): return await route.fulfill(status=404, body='')
        s.log.append((route.request.frame.page, u.path.removeprefix('/mes/ajax/transaction-reports/'), q.get('reportId')))
        if u.path.endswith('/request/get'):
            s.asked[q['reportId']] = 2; s.max_wait = max(s.max_wait, len(s.asked)); return await J(s.page(0, u.hostname))
        if u.path.endswith('/get'): return await J(s.page(int(q['offset']), u.hostname))
        if s.mode == 'auth' and q['reportId'] == 'id-2': return await J({'error': 'auth_required', 'signin_url': 'x'})
        if s.mode == 'blocked' and q['reportId'] == 'id-1': return await route.fulfill(status=403, body='no')
        if s.mode == 'late' and q['reportId'] == 'id-5' and 'SUMMARY' in q['statementType']: return await route.fulfill(status=200, content_type='text/html', body='<html>oops')
        if q['statementType'] == 'FULL_STATEMENT' and q['reportId'] not in s.ready: return await route.fulfill(status=400, body='')
        await route.fulfill(status=200, content_type='application/pdf', body=f'%PDF-1.4 {q["reportId"]} {q["statementType"]}')

HTML_COUNT = 'document.querySelectorAll("*").length'
TEXT = 'document.querySelector("#notice-text").textContent'

class Browser:
    """One browser with the extension, one eBay tab and one panel (opened as a tab: Playwright cannot click the icon)."""
    def __init__(s, ctx, dl, fake): s.ctx, s.dl, s.fake, s.errs = ctx, pathlib.Path(dl), fake, []
    def watch(s, page): page.on('pageerror', lambda e: s.errs.append(str(e))); return page
    async def start(s, url):
        s.ebay = s.watch(s.ctx.pages[0]); await s.ebay.goto(url)
        s.sw = sw = s.ctx.service_workers[0] if s.ctx.service_workers else await s.ctx.wait_for_event('serviceworker')
        s.url = f'chrome-extension://{sw.url.split("/")[2]}/src/panel/panel.html'
        s.panel = await s.open_panel()
    async def open_panel(s):
        p = s.watch(await s.ctx.new_page()); await p.goto(s.url); return p
    async def second_window(s, url=None):
        async with s.ctx.expect_page() as e: await s.panel.evaluate('chrome.windows.create({url: "about:blank"}).then(() => 0)')
        ebay = s.watch(await e.value); await ebay.goto(url or EBAY)   # blank first: a window's first request escapes the fake server
        wid = await s.panel.evaluate('chrome.windows.getAll({populate: true}).then(w => Math.max(...w.map(x => x.id)))')
        async with s.ctx.expect_page() as e: await s.panel.evaluate('([u, w]) => chrome.tabs.create({url: u, windowId: w}).then(() => 0)', [s.url, wid])
        return ebay, s.watch(await e.value)
    def files(s): return sorted(str(f.relative_to(s.dl)) for f in s.dl.rglob('*') if f.is_file())
    def pdf(s): return [f for f in s.files() if f.endswith('.pdf')]
    def report(s): return (s.dl / 'ebay-statements/report.txt').read_text('utf-8-sig')
    def downloads(s, page=None): return [r for pg, path, r in s.fake.log if path == 'download' and page in (None, pg)]
    async def done(s, p=None): return set(await (p or s.panel).evaluate("chrome.storage.local.get('done').then(r => r.done || [])"))
    async def job(s): return await s.panel.evaluate("chrome.storage.session.get(null).then(r => Object.keys(r).filter(k => k.startsWith('job:')).length)")
    async def locks(s, page): return await page.evaluate('navigator.locks.query().then(q => q.held.length)')
    async def discardable(s, value=None):
        return await s.panel.evaluate("""async v => {
            const [t] = await chrome.tabs.query({url: 'https://www.ebay.fr/mes/*'});
            if (v !== null) await chrome.tabs.update(t.id, {autoDiscardable: v});
            return (await chrome.tabs.get(t.id)).autoDiscardable }""", value)

page_of = lambda site: f'https://www.{site}/mes/transaction-reports?q=statement'
EBAY = page_of('ebay.fr')
async def listed(p): await p.locator('#go:not(:disabled)').wait_for(timeout=20000)
async def go(p): await p.locator('#go').click()
async def finished(p, timeout=300000): await p.locator('#stop').wait_for(state='hidden', timeout=timeout); await p.locator('#notice').wait_for(); return await p.evaluate(TEXT)
async def until(check, seconds=30):
    for _ in range(seconds * 20):
        if await check(): return
        await asyncio.sleep(.05)
    raise AssertionError('timeout: condition never became true')
async def only(p, period):
    """Period shortcut: month (last full month), year or all."""
    await p.locator(f'#period input[value="{period}"]').check()

@contextlib.asynccontextmanager
async def browser(p, ext, mode='ok', scheme='dark', url=EBAY):
    prof, dl, fake = tempfile.mkdtemp(), tempfile.mkdtemp(), Fake(mode)
    d = pathlib.Path(prof) / 'Default'; d.mkdir()
    (d / 'Preferences').write_text(json.dumps({'download': {'default_directory': dl, 'prompt_for_download': False}}))
    ctx = await p.chromium.launch_persistent_context(prof, channel='chromium', headless=True, color_scheme=scheme, args=[f'--disable-extensions-except={ext}', f'--load-extension={ext}', '--host-resolver-rules=MAP * ~NOTFOUND'], viewport={'width': 360, 'height': 720})
    await ctx.route('https://**/*', fake.handle)
    cdp = await ctx.browser.new_browser_cdp_session() if ctx.browser else await ctx.new_cdp_session(ctx.pages[0])
    try: await cdp.send('Browser.setDownloadBehavior', {'behavior': 'default'})
    except Exception as e: print('cdp', e)
    b = Browser(ctx, dl, fake)
    await b.start(url)
    try:
        yield b
        assert not b.errs, b.errs
    finally: await ctx.close()

async def full_run(p, ext):
    async with browser(p, ext) as b:
        before = await b.ebay.evaluate(HTML_COUNT)
        await listed(b.panel); assert await b.panel.locator('#go').inner_text() == 'Download 122 statements'
        await go(b.panel); await b.panel.get_by_text('eBay is preparing').wait_for(timeout=120000)
        await b.panel.close(); b.panel = await b.open_panel()          # closing the panel does not stop the job
        await b.panel.locator('#stop').wait_for(); n = await b.panel.locator('#count').inner_text()
        assert n.endswith('/ 122') and not n.startswith('0 '), n
        text = await finished(b.panel); assert text.startswith('Finished. 122 saved'), text
        assert len(b.pdf()) == 122 and len(b.downloads()) == 122 and 1 <= b.fake.max_wait <= 5
        for i, (y, m) in enumerate(b.fake.months):
            assert (b.dl / f'ebay-statements/detailed/{y}-{m:02}_ebay-statement_detailed_id-{i}.pdf').read_text() == f'%PDF-1.4 id-{i} FULL_STATEMENT'
            assert (b.dl / f'ebay-statements/summary/{y}-{m:02}_ebay-statement_summary_id-{i}.pdf').read_text() == f'%PDF-1.4 id-{i} SUMMARY_STATEMENT'
        assert await b.panel.locator('#go').is_disabled()                # nothing left to download
        assert await b.panel.locator('#overview').inner_text() == '100%\nSaved\n122\nNew, selected\n0\nNew, left out\n0'
        await b.panel.locator('#refresh').click(); await b.panel.locator('#content').wait_for(state='hidden'); await b.panel.locator('#content').wait_for()
        assert await b.panel.locator('#go').is_disabled()                # still nothing after reading the list again
        await b.panel.get_by_label('November 2026, summary').check()     # a saved statement can be taken again
        await go(b.panel); assert (await finished(b.panel)).startswith('Finished. 1 saved')
        assert len(b.downloads()) == 123 and len(b.pdf()) == 123         # the first PDF is kept next to the new one
        assert {'ebay-statements/summary/2026-11_ebay-statement_summary_id-0.pdf', 'ebay-statements/summary/2026-11_ebay-statement_summary_id-0 (1).pdf'} <= set(b.pdf())
        assert await b.ebay.evaluate(HTML_COUNT) == before               # the eBay page is untouched

async def selection(p, ext):
    async with browser(p, ext) as b:
        await listed(b.panel); await only(b.panel, 'month')
        assert [await b.panel.locator(f'#n-{x}').inner_text() for x in ('saved', 'picked', 'left')] == ['0', '2', '120']
        assert (await b.panel.locator('#period').inner_text()).split() == ['Period', 'November', 'One', 'year', 'All'] and await b.panel.get_by_role('radio', name='November 2026').is_checked()
        await b.panel.locator('#all-full').uncheck(); await b.panel.get_by_label('October 2026, summary').check(); await b.panel.get_by_label('October 2026, summary').uncheck()
        await b.panel.get_by_label('September 2026, detailed').check()
        assert await b.panel.locator('#go').inner_text() == 'Download 2 statements'
        await go(b.panel); await finished(b.panel)
        assert b.pdf() == ['ebay-statements/detailed/2026-09_ebay-statement_detailed_id-2.pdf', 'ebay-statements/summary/2026-11_ebay-statement_summary_id-0.pdf'], b.pdf()
        assert 'No missing month' in b.report()                          # gaps come from the whole list, not the selection
        await only(b.panel, 'year'); assert not await b.panel.get_by_label('March 2026, detailed').is_checked()  # column choice kept

async def two_accounts(p, ext):
    async with browser(p, ext) as b:
        await listed(b.panel); await only(b.panel, 'month'); await go(b.panel); await finished(b.panel)
        b.fake.account = 'other-'; b.fake.ready.add('other-0')           # same months, other account
        await b.panel.locator('#refresh').click(); await b.panel.locator('#content').wait_for(state='hidden'); await listed(b.panel)
        assert await b.panel.locator('#n-saved').inner_text() == '0'
        await go(b.panel); await finished(b.panel)
        for account in ('id-0', 'other-0'):
            for folder, kind in (('summary', 'SUMMARY'), ('detailed', 'FULL')):
                f = b.dl / f'ebay-statements/{folder}/2026-11_ebay-statement_{folder}_{account}.pdf'
                assert f.read_text() == f'%PDF-1.4 {account} {kind}_STATEMENT'
        assert len(b.pdf()) == 4, b.pdf()

async def failures(p, ext):
    async with browser(p, ext, 'late') as b:
        await listed(b.panel); await go(b.panel); text = await finished(b.panel); r = b.report()
        assert text.startswith('Finished, with some missing. 120 saved, 1 not ready yet, 1 failed'), text
        assert re.search(r'NOT READY YET +detailed/2026-04', r) and re.search(r'FAILED +summary/2026-06', r)
    for mode, words, saved in (('auth', 'asking for a sign-in', 2), ('blocked', 'refused the request', 1)):
        async with browser(p, ext, mode) as b:
            await listed(b.panel); await go(b.panel); text = await finished(b.panel)
            assert words in text and f'{saved} saved' in text and len(b.pdf()) == saved, text
            assert 'Interrupted: ' in b.report() and await b.discardable() is True and await b.job() == 0

async def bad_lists(p, ext):
    for mode, words in (('unreadable', 'Could not read page 2'), ('repeat', 'list is incomplete')):
        async with browser(p, ext, mode) as b:
            await b.panel.locator('#notice').wait_for(); text = await b.panel.evaluate(TEXT)
            assert words in text, text
            assert await b.panel.locator('#content').is_hidden() and await b.panel.locator('#go').is_hidden()
            assert await b.panel.locator('#notice-action').inner_text() == 'Copy diagnostic'
            await b.ctx.grant_permissions(['clipboard-read', 'clipboard-write']); await b.panel.bring_to_front()
            await b.panel.locator('#notice-action').click(); await b.panel.get_by_text('Copied').wait_for()
            d = await b.panel.evaluate('navigator.clipboard.readText()'); assert '"page":2' in d and 'private' not in d, d
    async with browser(p, ext, 'no-id') as b:
        await listed(b.panel); assert '1 statement has no download link' in await b.panel.evaluate(TEXT)
        assert await b.panel.locator('#go').inner_text() == 'Download 120 statements'

async def two_tabs(p, ext):
    async with browser(p, ext) as b:
        ebay2, panel2 = await b.second_window()
        await listed(b.panel); await listed(panel2)
        await only(b.panel, 'year'); await panel2.locator('#all-summary').uncheck()
        await asyncio.gather(b.panel.evaluate('document.querySelector("#go").click()'), panel2.evaluate('document.querySelector("#go").click()'))
        async def one_busy(): return 'Already running in another tab' in (await b.panel.evaluate(TEXT), await panel2.evaluate(TEXT))[0] + await panel2.evaluate(TEXT)
        await until(one_busy)
        first = 'Already running' in await panel2.evaluate(TEXT)
        win, lose, lose_tab = (b.panel, panel2, ebay2) if first else (panel2, b.panel, b.ebay)
        assert await b.job() == 1 and await lose.locator('#stop').is_hidden()
        await finished(win); assert b.downloads(lose_tab) == [], 'the refused tab downloaded something'
        one = await b.done(); assert len(one) == (24 if first else 61), len(one)
        await listed(lose); await go(lose); await finished(lose)
        want = {f'id-{i}|summary' for i in range(12)} | {f'id-{i}|full' for i in range(61)}
        both = await b.done(); assert one < both and both == want, len(both)
        assert await b.job() == 0

async def dead_record(p, ext):
    """A record left by a tab that is gone, or that works no more, does not block the next download."""
    async with browser(p, ext) as b:
        ebay2, panel2 = await b.second_window(); await listed(b.panel); await listed(panel2)
        idle = await panel2.evaluate("chrome.windows.getCurrent().then(w => chrome.tabs.query({windowId: w.id, url: 'https://www.ebay.fr/mes/*'})).then(t => t[0].id)")
        await b.panel.evaluate("id => chrome.storage.session.set({'job:999999': {original: true, id: 'a'}, ['job:' + id]: {original: true, id: 'b'}})", idle)
        await only(b.panel, 'month'); await go(b.panel); assert (await finished(b.panel)).startswith('Finished. 2 saved')
        assert await b.job() == 0

async def other_sites(p, ext):
    for site in ('ebay.com', 'ebay.de'):
        async with browser(p, ext, url=page_of(site)) as b:
            await listed(b.panel); assert await b.panel.get_by_text('Unknown date').count() == 0
            assert await b.panel.get_by_role('radio', name='November 2026').count() == 1
            await only(b.panel, 'year'); await go(b.panel); text = await finished(b.panel)
            assert text.startswith('Finished. 24 saved') and len(b.pdf()) == 24, text
            for i, (y, m) in enumerate(b.fake.months[:12]):
                assert (b.dl / f'ebay-statements/detailed/{y}-{m:02}_ebay-statement_detailed_id-{i}.pdf').read_text() == f'%PDF-1.4 id-{i} FULL_STATEMENT'
            assert await b.sw.evaluate("chrome.storage.local.get('site').then(r => r.site)") == f'https://www.{site}'

COUNT_ENDS = "() => { globalThis.ends = []; const end = HANDLERS['job-end']; HANDLERS['job-end'] = (m, id) => { ends.push(id); return end(m, id); }; }"
async def two_sites(p, ext):
    """navigator.locks does not reach the other site: the background must refuse the second download."""
    async with browser(p, ext, 'hold') as b:
        ebay2, panel2 = await b.second_window(page_of('ebay.de')); await listed(b.panel); await listed(panel2)
        tabs = await b.sw.evaluate("chrome.tabs.query({url: PAGE_MATCH}).then(l => Object.fromEntries(l.map(t => [siteOf(t.url), t.id])))")
        fr, de = tabs['https://www.ebay.fr'], tabs['https://www.ebay.de']
        record = lambda: b.sw.evaluate("chrome.storage.session.get(null).then(r => Object.entries(r).filter(([k]) => k.startsWith('job:')))")
        await b.sw.evaluate(COUNT_ENDS)
        await go(b.panel); await b.panel.get_by_text('eBay is preparing').wait_for(timeout=60000); held = await record()
        assert [k for k, _ in held] == [f'job:{fr}'] and await b.locks(b.ebay) == 1
        async def refused(): return 'Already running in another tab' in await panel2.evaluate(TEXT)
        await go(panel2); await until(refused)
        assert await panel2.locator('#stop').is_hidden() and await b.locks(ebay2) == 0
        # The working tab is frozen: it counts as busy, its record stays, and nobody else waits for it.
        frozen = asyncio.ensure_future(b.ebay.evaluate('() => { const t = Date.now(); while (Date.now() - t < 7000); }'))
        await asyncio.sleep(.3); r = await b.sw.evaluate("""async id => {
            const t0 = performance.now(), asked = HANDLERS['job-begin']({}, id);
            await new Promise(r => setTimeout(r, 200));
            const t1 = performance.now(); await inOrder(() => 0);
            const queue = performance.now() - t1, answer = await asked;
            return { answer, queue, wait: performance.now() - t0 } }""", de)
        assert not frozen.done() and r['answer'] == {'ok': False, 'busy': True} and r['queue'] < 500 and 2500 < r['wait'] < 5000, r
        assert await record() == held; await frozen
        assert await b.sw.evaluate('ends') == [] and b.downloads(ebay2) == [], 'the refused tab ended the job or downloaded something'
        b.fake.mode = 'ok'; await b.panel.locator('#stop').click(); await finished(b.panel); assert await b.job() == 0
        assert await b.sw.evaluate('ends') == [fr]
        await only(panel2, 'month'); await panel2.locator('#skip').uncheck(); await go(panel2); assert (await finished(panel2)).startswith('Finished. 2 saved')
    async with browser(p, ext) as b:                                         # both at the very same time
        ebay2, panel2 = await b.second_window(page_of('ebay.de')); await listed(b.panel); await listed(panel2)
        await asyncio.gather(*(x.evaluate('document.querySelector("#go").click()') for x in (b.panel, panel2)))
        async def one_busy(): return 'Already running' in await b.panel.evaluate(TEXT) + await panel2.evaluate(TEXT)
        await until(one_busy); first = 'Already running' in await panel2.evaluate(TEXT)
        win, lose_tab = (b.panel, ebay2) if first else (panel2, b.ebay)
        assert await b.job() == 1; await finished(win); assert b.downloads(lose_tab) == [] and len(b.pdf()) == 122

async def which_site(p, ext):
    async with browser(p, ext) as b:
        await listed(b.panel)
        for tag, site in {'fr-FR': 'ebay.fr', 'fr': 'ebay.fr', 'en-GB': 'ebay.co.uk', 'en-US': 'ebay.com', 'en': 'ebay.com', 'en-AU': 'ebay.com.au', 'de-AT': 'ebay.at', 'de-CH': 'ebay.ch',
                          'nl-BE': 'benl.ebay.be', 'fr-BE': 'befr.ebay.be', 'fr-CA': 'cafr.ebay.ca', 'en-CA': 'ebay.ca', 'zh-Hant-HK': 'ebay.com.hk', 'ca': 'ebay.com', 'ja-JP': 'ebay.com'}.items():
            assert await b.sw.evaluate('tag => siteForLanguage(tag)', tag) == f'https://www.{site}', tag
        usual = lambda stored: b.sw.evaluate("async v => { await chrome.storage.local.clear(); await chrome.storage.local.set(v); return usualSite(); }", stored)
        language = await b.sw.evaluate('siteForLanguage(navigator.language)'); assert language != 'https://www.ebay.fr'
        assert await usual({}) == language                                            # new user
        assert await usual({'done': ['id-0|full']}) == 'https://www.ebay.fr'          # update from a version that only knew eBay.fr
        assert await usual({'done': ['id-0|full'], 'site': 'https://www.ebay.it'}) == 'https://www.ebay.it'
        assert await usual({'site': 'https://example.com'}) == language
        # Asked from the page of another eBay site, the click opens the statements of that site.
        await b.ebay.goto('https://www.ebay.de/mes/other'); await b.ebay.bring_to_front()
        await b.sw.evaluate("async () => { const [t] = await chrome.tabs.query({active: true, url: SITES.map(s => s + '/*')}); await showPage(t.windowId); }")
        async def opened():
            urls = await b.sw.evaluate("chrome.tabs.query({}).then(l => l.map(t => t.pendingUrl || t.url || ''))")
            return [u for u in urls if 'transaction-reports' in u] == [page_of('ebay.de')]
        await until(opened)

async def follow_tab(p, ext):
    async with browser(p, ext) as b:
        await listed(b.panel)
        b.fake.account = 'other-'
        de = b.watch(await b.ctx.new_page()); await de.goto(page_of('ebay.de')); await de.bring_to_front()
        shown = lambda: b.panel.evaluate("[...document.querySelectorAll('tbody.months th')].length && !document.querySelector('#content').hidden && !document.querySelector('#go').disabled")
        reads = lambda page: len([1 for pg, path, _ in b.fake.log if pg == page and path == 'get'])
        async def followed(): return reads(de) == 3 and await shown()
        await until(followed)
        await only(b.panel, 'month'); await b.panel.evaluate('document.querySelector("#go").click()'); await finished(b.panel)
        assert len(b.downloads(de)) == 2 and b.downloads(b.ebay) == []
        b.fake.mode = 'hold'; await only(b.panel, 'all'); await b.panel.evaluate('document.querySelector("#go").click()')
        await b.panel.get_by_text('eBay is preparing').wait_for(timeout=60000)
        await b.ebay.bring_to_front(); await asyncio.sleep(1)                 # a running download stays in view
        assert await b.panel.locator('#stop').is_visible() and len(b.downloads(b.ebay)) == 0
        await b.panel.evaluate('document.querySelector("#stop").click()'); await finished(b.panel)

async def interruptions(p, ext):
    for how in ('reload', 'close', 'leave'):
        async with browser(p, ext) as b:
            await listed(b.panel); assert await b.discardable() is True
            await go(b.panel)
            async def some(): return len(await b.done()) >= 5
            await until(some); assert await b.discardable() is False and await b.job() == 1
            if how == 'reload': await b.ebay.reload()
            elif how == 'close': await b.ebay.close()
            else: await b.ebay.goto('https://www.ebay.fr/mes/other')
            await b.panel.get_by_text('Interrupted.').wait_for(timeout=15000)
            assert await b.job() == 0
            if how != 'close': assert await b.discardable() is True and await b.locks(b.ebay) == 0
            kept = await b.done(); assert 5 <= len(kept) < 122
            again = await b.open_panel(); await again.get_by_text('Interrupted.').wait_for(); await again.close()
            await b.panel.locator('#notice-action').click()
            await b.panel.get_by_text('Interrupted.').wait_for(state='hidden'); await listed(b.panel)
            assert await b.done() == kept
            assert await b.panel.locator('#go').inner_text() == f'Download {122 - len(kept)} statements'
            n = len(b.downloads()); await go(b.panel); await finished(b.panel)
            assert len(b.downloads()) - n == 122 - len(kept) and len(await b.done()) == 122
            print('   ', how, 'kept', len(kept))

async def discarding(p, ext):
    for original in (True, False):
        async with browser(p, ext) as b:
            await listed(b.panel); await b.discardable(original); await only(b.panel, 'month')
            await go(b.panel); await finished(b.panel); assert await b.discardable() is original      # normal end
            await only(b.panel, 'all'); await go(b.panel)
            async def some(): return len(await b.done()) >= 7
            await until(some); assert await b.discardable() is False
            await b.panel.locator('#stop').click(); text = await finished(b.panel)
            assert text.startswith('Stopped.') and await b.discardable() is original and await b.job() == 0  # Stop
            b.fake.mode = 'blocked'; b.fake.ready.add('id-1')
            await b.panel.locator('#skip').uncheck(); await only(b.panel, 'year'); await go(b.panel)
            assert 'refused' in await finished(b.panel) and await b.discardable() is original            # error
            b.fake.mode = 'ok'; await only(b.panel, 'all'); await go(b.panel); await b.panel.locator('#stop').wait_for()
            async def working(): return await b.job() == 1 and await b.discardable() is False
            await until(working); await b.ebay.reload(); await b.panel.get_by_text('Interrupted.').wait_for()
            assert await b.discardable() is original                                                       # reload

async def theme(p, ext):
    async with browser(p, ext, scheme='light') as b:
        await listed(b.panel); await b.panel.bring_to_front()
        now = lambda: b.panel.evaluate('document.documentElement.dataset.theme')
        circle = """() => new Promise((ok, ko) => {
            document.querySelector('#theme').click(); const sizes = [], t0 = performance.now();
            const look = () => {
                const a = document.getAnimations().find(a => a.effect.pseudoElement === '::view-transition-new(root)' && a.effect.getKeyframes()[0]?.clipPath);
                if (a) sizes.push(parseFloat(getComputedStyle(document.documentElement, '::view-transition-new(root)').clipPath.slice(7)));
                if (sizes.length && !a) return ok({ sizes, far: Math.hypot(innerWidth, innerHeight) });
                performance.now() - t0 > 5000 ? ko(new Error(sizes.length ? 'the circle never ends' : 'no circle')) : requestAnimationFrame(look); };
            look(); })"""
        assert await now() == 'light'
        for want in ('dark', 'light', 'dark'):
            r = await b.panel.evaluate(circle); s = r['sizes']
            assert await now() == want and len(s) > 5 and s == sorted(s) and s[0] < 60 and s[-1] > r['far'] * .6, r
        await b.panel.reload(); await listed(b.panel); assert await now() == 'dark'          # the choice is kept
        await b.panel.emulate_media(color_scheme='light', reduced_motion='reduce')
        await b.panel.locator('#theme').click(); assert await now() == 'light'               # no animation, still switches
        async def dark(): return await now() == 'dark'
        await b.panel.emulate_media(color_scheme='dark'); await until(dark)                  # follows the system again

async def pictures(p, ext, folder):
    for scheme in ('dark', 'light'):
        async with browser(p, ext, 'hold', scheme) as b:
            shot = lambda name: b.panel.screenshot(path=f'{folder}/{scheme}-{name}.png')
            await listed(b.panel); await b.panel.bring_to_front(); await asyncio.sleep(.4); await shot('1-list')
            await b.panel.set_viewport_size({'width': 280, 'height': 720}); await shot('2-narrow')
            boxes = [await b.panel.locator(f'#all-{t}').locator('..').bounding_box() for t in ('summary', 'full')]
            assert boxes[0]['x'] + boxes[0]['width'] <= boxes[1]['x'] and boxes[1]['x'] + boxes[1]['width'] <= 280, boxes
            await b.panel.set_viewport_size({'width': 360, 'height': 720})
            await only(b.panel, 'year'); await go(b.panel); await b.panel.get_by_text('eBay is preparing').wait_for(); await shot('3-running')
            await b.ebay.reload(); await b.panel.get_by_text('Interrupted.').wait_for(); await b.panel.locator('#go').wait_for()
            await asyncio.sleep(1.2); assert await b.panel.locator('.state.pop').count() == 0; await shot('4-interrupted')

async def main():
    tmp = pathlib.Path(tempfile.mkdtemp()) / 'ext'; shutil.copytree(root / 'dist/chrome', tmp)
    c = (tmp / 'src/config.js').read_text()
    for k, v in dict(pauseMs=5, pollMs=150, prepareTimeoutMs=3000, retryMs=10, busyMs=50).items(): c = re.sub(rf'{k}: [^,]+,', f'{k}: {v},', c)
    (tmp / 'src/config.js').write_text(c)
    async with async_playwright() as p:
        for test in (full_run, selection, two_accounts, failures, bad_lists, two_tabs, dead_record, other_sites, two_sites, which_site, follow_tab, interruptions, discarding, theme):
            await test(p, tmp); print('OK', test.__name__, flush=True)
        if len(sys.argv) > 1: await pictures(p, tmp, sys.argv[1]); print('OK pictures')
if __name__ == "__main__": asyncio.run(main())
