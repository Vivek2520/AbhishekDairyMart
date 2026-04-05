const fs = require('fs');
const path = require('path');

const androidPublicDir = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'assets', 'public');
const adminDir = path.join(androidPublicDir, 'admin');

if (!fs.existsSync(androidPublicDir)) {
    console.error('[Capacitor] Android public assets directory not found:', androidPublicDir);
    process.exit(1);
}

if (fs.existsSync(adminDir)) {
    fs.rmSync(adminDir, { recursive: true, force: true });
}

fs.mkdirSync(adminDir, { recursive: true });
fs.writeFileSync(
    path.join(adminDir, 'dashboard.html'),
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Redirecting...</title>
  <meta http-equiv="refresh" content="0; url=../index.html">
  <script>
    window.location.replace('../index.html');
  </script>
</head>
<body></body>
</html>
`,
    'utf8'
);

for (const entry of fs.readdirSync(androidPublicDir)) {
    if (/^todo.*\.md$/i.test(entry)) {
        fs.rmSync(path.join(androidPublicDir, entry), { force: true });
    }
}

console.log('[Capacitor] Pruned Android web assets to the customer-facing bundle.');
