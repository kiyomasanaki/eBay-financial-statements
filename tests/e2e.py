"""End-to-end test on a fake eBay page (never contacts eBay). Its data is in French, like eBay.fr."""
import asyncio, json, pathlib, re, shutil, sys, tempfile
from urllib.parse import urlparse, parse_qs
from playwright.async_api import async_playwright
root = pathlib.Path(__file__).resolve().parent.parent
FR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']

class Fake:
    def __init__(s, mode='ok'):
        s.mode, s.ready, s.asked, s.polls, s.max_wait, s.log = mode, set(), {}, 0, 0, []
        s.months = []
        y, m = 2026, 11
        for i in range(61):
            s.months.append((y, m)); m -= 1
            if m == 0: y, m = y - 1, 12
        s.ready = {f'id-{i}' for i in range(4)}
    def page(s, off):
        for k in list(s.asked):
            s.asked[k] -= 1
            if s.asked[k] <= 0 and not (s.mode == 'late' and k == 'id-7'): s.ready.add(k); del s.asked[k]
        rows = []
        for i, (y, m) in list(enumerate(s.months))[off:off + 30]:
            rid, t = f'id-{i}', f'{FR[m-1]} {y}'
            def o(f, a, st): return {'disabled': rid in s.asked and f != 'DOWNLOAD_SUMMARY_STATEMENT', 'fieldId': f, 'paramValue': f, 'action': {'name': a, 'params': {'filename': f'{t} relevé.pdf', 'q': 'statement', 'reportId': rid, 'statementType': st}}}
            txt = lambda h, v: {'headerId': h, 'label': {'textSpans': [{'text': v}]}}
            rows.append([txt('documentName', f'Relevé du {t}'), txt('dateRange', f'01 {t} - 28 {t}'), {'headerId': 'options', 'dataItems': [{'contextMenu': {'menuOptions': [
                o('DOWNLOAD_SUMMARY_STATEMENT', 'DOWNLOAD_SUMMARY_STATEMENT', 'SUMMARY_STATEMENT'),
                o('DOWNLOAD_FULL_STATEMENT', ('DOWNLOAD' if rid in s.ready else 'REQUEST') + '_FULL_STATEMENT', 'FULL_STATEMENT')]}}]}])
        pag = {'next': {'action': {'params': {'limit': '30', 'offset': str(off + 30), 'q': 'statement'}}}} if off + 30 < 61 else {}
        return {'modules': {'reportDataRows': rows, 'paginationModel': pag}}
    async def handle(s, route):
        u = urlparse(route.request.url); q = {k: v[0] for k, v in parse_qs(u.query).items()}
        J = lambda d: route.fulfill(status=200, content_type='application/json', body=json.dumps(d))
        if u.path == '/mes/transaction-reports': return await route.fulfill(status=200, content_type='text/html', body='<!doctype html><html lang=fr><meta charset=utf-8><title>Test</title><h1>Fake test page</h1>')
        if not u.path.startswith('/mes/ajax'): return await route.fulfill(status=404, body='')
        s.log.append(u.path.rsplit('/', 2)[-2] + '/' + u.path.rsplit('/', 1)[-1])
        if u.path.endswith('/request/get'):
            s.asked[q['reportId']] = 2; s.max_wait = max(s.max_wait, len(s.asked)); return await J(s.page(0))
        if u.path.endswith('/get'): return await J(s.page(int(q['offset'])))
        if s.mode == 'auth' and q['reportId'] == 'id-2': return await J({'error': 'auth_required', 'signin_url': 'x'})
        if s.mode == 'blocked' and q['reportId'] == 'id-1': return await route.fulfill(status=403, body='no')
        if s.mode == 'late' and q['reportId'] == 'id-5' and 'SUMMARY' in q['statementType']: return await route.fulfill(status=200, content_type='text/html', body='<html>oops')
        if q['statementType'] == 'FULL_STATEMENT' and q['reportId'] not in s.ready: return await route.fulfill(status=400, body='')
        await route.fulfill(status=200, content_type='application/pdf', body=f'%PDF-1.4 {q["reportId"]} {q["statementType"]}')

async def session(p, ext, mode, shots=None, twice=False):
    prof, dl, fake = tempfile.mkdtemp(), tempfile.mkdtemp(), Fake(mode)
    d = pathlib.Path(prof) / 'Default'; d.mkdir()
    (d / 'Preferences').write_text(json.dumps({'download': {'default_directory': dl, 'prompt_for_download': False}}))
    ctx = await p.chromium.launch_persistent_context(prof, channel='chromium', headless=True, args=[f'--disable-extensions-except={ext}', f'--load-extension={ext}'], viewport={'width': 1100, 'height': 700})
    await ctx.route('**/*', fake.handle)
    page = ctx.pages[0]; errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    cdp = await ctx.browser.new_browser_cdp_session() if ctx.browser else await ctx.new_cdp_session(page)
    try: await cdp.send('Browser.setDownloadBehavior', {'behavior': 'default'})
    except Exception as e: print('cdp', e)
    await page.goto('https://www.ebay.fr/mes/transaction-reports?q=statement')
    out = []
    for n in range(2 if twice else 1):
        await page.locator('#rfe-panel .go').wait_for()
        if shots and n == 0: await page.screenshot(path=f'{shots}/1.png')
        before = len(fake.log)
        await page.locator('#rfe-panel .go').click()
        if shots and n == 0:
            await page.get_by_text('eBay is preparing').wait_for(timeout=120000); await page.screenshot(path=f'{shots}/2.png')
        await page.locator('#rfe-panel #msg').wait_for(state='visible', timeout=300000)
        if shots and n == 0: await page.screenshot(path=f'{shots}/3.png')
        out.append((await page.locator('#rfe-panel #msg').inner_text(), len([x for x in fake.log[before:] if x.endswith('download')])))
    await ctx.close()
    files = sorted(str(f.relative_to(dl)) for f in pathlib.Path(dl).rglob('*') if f.is_file())
    return out, files, fake, errs, pathlib.Path(dl)

async def main():
    tmp = pathlib.Path(tempfile.mkdtemp()) / 'ext'; shutil.copytree(root / 'dist/chrome', tmp)
    c = (tmp / 'src/config.js').read_text()
    for k, v in dict(pauseMs=5, pollMs=150, prepareTimeoutMs=3000, retryMs=10, busyMs=50).items(): c = re.sub(rf'{k}: [^,]+,', f'{k}: {v},', c)
    (tmp / 'src/config.js').write_text(c)
    async with async_playwright() as p:
        out, files, f, errs, dl = await session(p, tmp, 'ok', sys.argv[1] if len(sys.argv) > 1 else None, True)
        print(out, len(files), files[:2], files[-2:], 'max waiting', f.max_wait, errs)
        pdf = [x for x in files if x.endswith('.pdf')]
        assert len(pdf) == 122 and f.max_wait <= 5 and out[1][1] == 0 and not errs
        for i, (y, m) in enumerate(f.months):
            assert (dl / f'ebay-statements/detailed/{y}-{m:02}_ebay-statement_detailed.pdf').read_text() == f'%PDF-1.4 id-{i} FULL_STATEMENT'
            assert (dl / f'ebay-statements/summary/{y}-{m:02}_ebay-statement_summary.pdf').read_text() == f'%PDF-1.4 id-{i} SUMMARY_STATEMENT'
        for mode in ('late', 'auth', 'blocked'):
            out, files, f, errs, dl = await session(p, tmp, mode)
            print(mode, out, len(files), errs)
            r = (dl / 'ebay-statements/report.txt').read_text('utf-8-sig'); print('\n'.join([x for x in r.splitlines() if not x.startswith('OK') and 'NOT PROCESSED' not in x][:6]))
asyncio.run(main())
