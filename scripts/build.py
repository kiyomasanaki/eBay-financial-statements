"""Build dist/chrome, dist/firefox and their .zip archives."""
import json, pathlib, shutil, zipfile
root = pathlib.Path(__file__).resolve().parent.parent
dist = root / 'dist'
shutil.rmtree(dist, ignore_errors=True)
base = json.loads((root / 'manifest.base.json').read_text('utf8'))
extra = {
    'chrome': {'minimum_chrome_version': '116', 'permissions': base['permissions'] + ['sidePanel'],
               'side_panel': {'default_path': 'src/panel/panel.html'}, 'background': {'service_worker': 'src/background.js'}},
    'firefox': {'background': {'scripts': ['src/background.js']},
                'sidebar_action': {'default_panel': 'src/panel/panel.html', 'default_title': base['name'],
                                   'default_icon': base['icons'], 'open_at_install': False},
                'browser_specific_settings': {'gecko': {
        'id': 'ebay-financial-statements@kiyomasanaki', 'strict_min_version': '140.0',
        'data_collection_permissions': {'required': ['none']}}}},
}
for name, more in extra.items():
    out = dist / name
    for d in ('src', 'icons'):
        shutil.copytree(root / d, out / d)
    (out / 'manifest.json').write_text(json.dumps({**base, **more}, ensure_ascii=False, indent=2), 'utf8')
    with zipfile.ZipFile(dist / f'ebay-statements-{name}-{base["version"]}.zip', 'w', zipfile.ZIP_DEFLATED) as z:
        for f in sorted(out.rglob('*')):
            if f.is_file():
                z.write(f, f.relative_to(out).as_posix())
    print('OK', name)
