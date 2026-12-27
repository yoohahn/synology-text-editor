#!/bin/sh
# Structural validation for the built TextEditor .spk package.
#
# Usage: sh tests/validate-spk.sh dist/simpletexteditor-1.1.0-0001.spk
#
# This catches packaging mistakes that would otherwise only show up when
# installing on DSM (wrong INFO fields, missing icons, non-executable install
# scripts, a broken nested package.tgz, missing UI files, remote assets that
# the offline DSM UI cannot load, ...). It does not replace testing on a NAS.

set -eu

SPK=${1:-}
if [ -z "$SPK" ] || [ ! -f "$SPK" ]; then
  echo "Usage: $0 <path-to.spk>" >&2
  exit 2
fi

fail() {
  printf 'FAIL: %s\n' "$*" >&2
  exit 1
}

ok() {
  printf '  ok  %s\n' "$*"
}

WORK=$(mktemp -d "${TMPDIR:-/tmp}/simpletexteditor-spk.XXXXXX")
trap 'rm -rf "$WORK"' EXIT HUP INT TERM

printf 'Validating %s\n' "$SPK"

# ------------------------------------------------------------- Outer archive

tar -xf "$SPK" -C "$WORK" || fail "not a valid uncompressed tar archive"
ok "outer archive extracts"

# DSM Package Center rejects gzip-compressed outer archives and macOS PAX
# archives. The outer archive must be POSIX ustar with INFO as the first entry.
if [ "$(LC_ALL=C od -An -tx1 -N2 "$SPK" | tr -d ' \n')" = "1f8b" ]; then
  fail "outer archive is gzip-compressed; the .spk must be an uncompressed tar archive"
fi
if [ "$(LC_ALL=C dd if="$SPK" bs=1 skip=257 count=6 2>/dev/null)" != "ustar" ]; then
  fail "outer archive is not in POSIX ustar format (first header magic is not ustar)"
fi

tar -tf "$SPK" > "$WORK/outer-list.txt"

first_entry=$(head -n 1 "$WORK/outer-list.txt" | sed 's#^\./##')
[ "$first_entry" = "INFO" ] || fail "INFO must be the first entry in the outer archive (found: $first_entry)"

if grep -Eq '^\./' "$WORK/outer-list.txt"; then
  fail "outer archive entries must not start with './'"
fi

if grep -Eq '(^/|(^|/)\.\.(/|$)|\.DS_Store|(^|/)\._)' "$WORK/outer-list.txt"; then
  fail "outer archive contains an absolute path, '..', .DS_Store or AppleDouble file"
fi

for required in \
  INFO \
  package.tgz \
  conf/privilege \
  scripts/preinst \
  scripts/postinst \
  scripts/preuninst \
  scripts/postuninst \
  scripts/preupgrade \
  scripts/postupgrade \
  scripts/start-stop-status \
  PACKAGE_ICON.PNG \
  PACKAGE_ICON_256.PNG
do
  [ -f "$WORK/$required" ] || fail "missing from outer archive: $required"
done
ok "required outer files are present"

for top in $(sed 's#^\./##' "$WORK/outer-list.txt" | cut -d/ -f1 | sort -u); do
  case "$top" in
    INFO|package.tgz|scripts|conf|PACKAGE_ICON.PNG|PACKAGE_ICON_256.PNG) ;;
    *) fail "unexpected top-level entry in outer archive: $top" ;;
  esac
done
ok "no unexpected top-level entries"

# ---------------------------------------------------------------------- INFO

INFO_FILE="$WORK/INFO" node <<'NODE'
const fs = require('fs');
const assert = require('assert');

const lines = fs
  .readFileSync(process.env.INFO_FILE, 'utf8')
  .split(/\r?\n/)
  .filter((line) => line.trim() !== '');
const info = {};
for (const line of lines) {
  const match = /^([a-z0-9_]+)="([^"]*)"$/.exec(line);
  assert.ok(match, `INFO line is not key="value": ${line}`);
  assert.ok(!(match[1] in info), `duplicate INFO key: ${match[1]}`);
  info[match[1]] = match[2];
}

for (const key of [
  'package',
  'version',
  'os_min_ver',
  'displayname',
  'description',
  'maintainer',
  'arch',
  'thirdparty',
  'dsmuidir',
  'dsmappname',
  'ctl_stop',
]) {
  assert.ok(info[key], `INFO is missing ${key}`);
}
assert.equal(info.package, 'simpletexteditor');
assert.match(info.version, /^\d+\.\d+\.\d+-\d{4,}$/, 'version is not filled in as X.Y.Z-NNNN');
assert.ok(!info.version.includes('@VERSION@'), 'version placeholder was not replaced');
assert.equal(info.arch, 'noarch');
assert.equal(info.os_min_ver, '7.0-40000');
assert.equal(info.dsmuidir, 'ui');
assert.equal(info.dsmappname, 'SYNO.SDS.SimpleTextEditor.AppInstance');
assert.equal(info.ctl_stop, 'no');
assert.equal(info.thirdparty, 'yes');
assert.ok(info.displayname.length > 0 && info.description.length > 0 && info.maintainer.length > 0);
NODE
ok "INFO metadata is complete and valid"

# ------------------------------------------------------------------- Scripts

for name in preinst postinst preuninst postuninst preupgrade postupgrade start-stop-status; do
  file="$WORK/scripts/$name"
  [ -x "$file" ] || fail "scripts/$name is not executable"
  sh -n "$file" || fail "scripts/$name has shell syntax errors"
  first_line=$(head -n 1 "$file")
  [ "$first_line" = "#!/bin/sh" ] || fail "scripts/$name must start with #!/bin/sh"
done

for action in start stop status; do
  sh "$WORK/scripts/start-stop-status" "$action" >/dev/null 2>&1 ||
    fail "start-stop-status $action should succeed as a no-op"
done
if sh "$WORK/scripts/start-stop-status" bogus >/dev/null 2>&1; then
  fail "start-stop-status should reject unknown actions"
fi
if sh "$WORK/scripts/start-stop-status" log >/dev/null 2>&1; then
  fail "start-stop-status log should report that no log exists"
fi
ok "install scripts are executable, syntactically valid and non-startable"

# ------------------------------------------------------------- conf/privilege

PRIVILEGE_FILE="$WORK/conf/privilege" node <<'NODE'
const fs = require('fs');
const assert = require('assert');
const data = JSON.parse(fs.readFileSync(process.env.PRIVILEGE_FILE, 'utf8'));
assert.equal(data.defaults && data.defaults['run-as'], 'package');
NODE
ok "conf/privilege runs the package as the unprivileged package user"

# ------------------------------------------------------------- Inner package

mkdir -p "$WORK/pkg"
tar -tzf "$WORK/package.tgz" > "$WORK/inner-list.txt" || fail "package.tgz is not a valid tar.gz archive"

if grep -Eq '(^/|(^|/)\.\.(/|$)|\.DS_Store|(^|/)\._|node_modules)' "$WORK/inner-list.txt"; then
  fail "package.tgz contains an unsafe, macOS metadata or node_modules entry"
fi
if sed 's#^\./##' "$WORK/inner-list.txt" | grep -Ev '^ui(/|$)' >/dev/null; then
  fail "package.tgz contains entries outside ui/"
fi
tar -xzf "$WORK/package.tgz" -C "$WORK/pkg" || fail "could not extract package.tgz"

for file in \
  ui/config \
  ui/dsm-wrapper.js \
  ui/index.html \
  ui/css/style.css \
  ui/js/app.js \
  ui/js/api.js \
  ui/js/encoding.js \
  ui/js/paths.js \
  ui/js/syntax.js \
  ui/js/theme-init.js
do
  [ -f "$WORK/pkg/$file" ] || fail "package.tgz is missing $file"
done
for size in 16 24 32 48 64 72 256; do
  [ -f "$WORK/pkg/ui/images/icon_$size.png" ] || fail "package.tgz is missing ui/images/icon_$size.png"
done
ok "nested package.tgz has the expected ui/ files"

# --------------------------------------------- UI config, icons, CSP, assets

UI_PKG_DIR="$WORK/pkg" SPK_DIR="$WORK" node <<'NODE'
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = process.env.UI_PKG_DIR;
const spk = process.env.SPK_DIR;

// DSM desktop app registration: an ExtJS AppWindow (not a pop-up .url entry)
// so DSM 7 opens TextEditor as a native, draggable desktop window.
const config = JSON.parse(fs.readFileSync(path.join(root, 'ui/config'), 'utf8'));
assert.ok(!config['.url'], 'ui/config must not use the pop-up .url registration');
const moduleEntries = config['dsm-wrapper.js'];
assert.ok(moduleEntries, 'ui/config must load dsm-wrapper.js');
const app = moduleEntries['SYNO.SDS.SimpleTextEditor.AppInstance'];
const appWindow = moduleEntries['SYNO.SDS.SimpleTextEditor.AppWindow'];
assert.ok(app, 'ui/config is missing SYNO.SDS.SimpleTextEditor.AppInstance');
assert.ok(appWindow, 'ui/config is missing SYNO.SDS.SimpleTextEditor.AppWindow');
assert.equal(app.type, 'app');
assert.equal(appWindow.type, 'lib');
assert.equal(app.appWindow, 'SYNO.SDS.SimpleTextEditor.AppWindow');
assert.deepEqual(app.depend, ['SYNO.SDS.SimpleTextEditor.AppWindow']);
assert.equal(app.icon, 'images/icon_{0}.png');
assert.equal(appWindow.icon, 'images/icon_{0}.png');
assert.equal(app.allUsers, true);
assert.equal(app.allowMultiInstance, false);
assert.equal(app.grantPrivilege, 'all');
assert.equal(app.advanceGrantPrivilege, true);
assert.ok(app.title && app.desc, 'ui/config entry needs title and desc');

// The wrapper must define both Ext classes and embed the standalone page.
const wrapper = fs.readFileSync(path.join(root, 'ui', 'dsm-wrapper.js'), 'utf8');
assert.match(wrapper, /Ext\.define\(\s*['"]SYNO\.SDS\.SimpleTextEditor\.AppInstance['"]/);
assert.match(wrapper, /Ext\.define\(\s*['"]SYNO\.SDS\.SimpleTextEditor\.AppWindow['"]/);
assert.match(wrapper, /extend:\s*['"]SYNO\.SDS\.AppInstance['"]/);
assert.match(wrapper, /extend:\s*['"]SYNO\.SDS\.AppWindow['"]/);
assert.match(wrapper, /\/webman\/3rdparty\/simpletexteditor\/index\.html/);
assert.ok(!/eval\s*\(|new Function\s*\(/i.test(wrapper));

// PNG helper
function pngSize(file) {
  const data = fs.readFileSync(file);
  assert.equal(
    data.subarray(0, 8).toString('hex'),
    '89504e470d0a1a0a',
    `${path.basename(file)} does not have a PNG signature`,
  );
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

for (const size of [16, 24, 32, 48, 64, 72, 256]) {
  const dims = pngSize(path.join(root, 'ui', 'images', `icon_${size}.png`));
  assert.deepEqual(dims, { width: size, height: size }, `icon_${size}.png has wrong dimensions`);
}
assert.deepEqual(pngSize(path.join(spk, 'PACKAGE_ICON.PNG')), { width: 64, height: 64 });
assert.deepEqual(pngSize(path.join(spk, 'PACKAGE_ICON_256.PNG')), { width: 256, height: 256 });

// HTML must be self-contained: CSP present, no inline script/style, no remote URLs
const html = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
assert.match(
  html,
  /<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]+content=["'][^"']*default-src 'self'/i,
  'index.html must declare a restrictive Content-Security-Policy',
);
assert.ok(!/https?:\/\//i.test(html), 'index.html must not reference remote URLs');
assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'index.html must not contain inline scripts');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'index.html must not contain inline event handlers');
assert.ok(!/\sstyle\s*=/i.test(html), 'index.html must not contain inline styles');
for (const id of ['theme-select', 'profile-select', 'editor-highlight', 'editor-textarea']) {
  assert.ok(html.includes(`id="${id}"`), `index.html is missing #${id}`);
}
assert.match(html, /<script[^>]+src=["']js\/theme-init\.js\?v=[^"']+["']/i, 'theme init script must load before first paint');
assert.ok(!/eval\s*\(|new Function\s*\(/i.test(fs.readFileSync(path.join(root, 'ui', 'js', 'app.js'), 'utf8')));

for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
  const ref = match[1];
  if (ref.startsWith('data:') || ref.startsWith('#')) continue;
  assert.ok(!/^[a-z][a-z0-9+.-]*:/i.test(ref), `index.html uses a non-local URL: ${ref}`);
  assert.ok(fs.existsSync(path.join(root, 'ui', ref.split('?')[0])), `index.html references a missing file: ${ref}`);
}

// Browsers cache assets across upgrades, so every JS/CSS URL carries the version.
const version = /^version="([^"]+)"$/m.exec(fs.readFileSync(path.join(spk, 'INFO'), 'utf8'))[1];
const appJs = fs.readFileSync(path.join(root, 'ui', 'js', 'app.js'), 'utf8');
const assetUrls = [
  ...[...html.matchAll(/(?:src|href)=["']([^"']+\.(?:js|css)[^"']*)["']/g)].map((match) => match[1]),
  ...[...appJs.matchAll(/from '(\.[^']+)'/g)].map((match) => match[1]),
];
assert.equal(assetUrls.length, 7, 'expected 3 assets in index.html and 4 imports in app.js');
for (const url of assetUrls) assert.ok(url.endsWith(`?v=${version}`), `${url} must end with ?v=${version}`);

// CSS and JS shipped in the package must not load anything from the network
const uiDir = path.join(root, 'ui');
function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}
for (const file of walk(uiDir)) {
  if (!/\.(css|js)$/.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!/https?:\/\//i.test(text), `${path.relative(root, file)} references a remote URL`);
  assert.ok(!/@import\b/i.test(text), `${path.relative(root, file)} uses @import`);
}
NODE
ok "ui/config, icons, CSP and offline-only assets are valid"

echo "SPK validation passed."
