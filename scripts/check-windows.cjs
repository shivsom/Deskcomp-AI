// Tries the parts that need a real Windows desktop: sitting on a window that moves, and
// hearing music. Run `npx vite build`, then `npx electron scripts/check-windows.cjs`.
// It uses its own settings folder and never touches other windows or prints their titles.
const { app, BrowserWindow, screen, ipcMain } = require('electron');
const path = require('node:path'),
  fs = require('node:fs'),
  os = require('node:os'),
  { spawn } = require('node:child_process');
const REPO = process.cwd(),
  OUT = path.join(os.tmpdir(), 'cailin-check');
fs.mkdirSync(OUT, { recursive: true });
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (process.argv.includes('--target')) {
  app.setPath('userData', path.join(OUT, 'target'));
  app.whenReady().then(async () => {
    const w = new BrowserWindow({ x: 350, y: 430, width: 800, height: 320, title: 'Cai Lin test seat' });
    // Quiet drums at 128 beats a minute.
    await w.loadURL('data:text/html,<title>Cai Lin test seat</title><body>test seat');
    w.webContents.executeJavaScript(
      `{const c=new AudioContext(),n=c.sampleRate*60/128*2|0,b=c.createBuffer(1,n,c.sampleRate),d=b.getChannelData(0);
      for(let i=0;i<n;i++){const t=(i%(n/2))/c.sampleRate;d[i]=Math.sin(2*Math.PI*60*t)*Math.exp(-t*14)+.25*Math.sin(2*Math.PI*330*i/c.sampleRate)+.3*(Math.random()*2-1)*Math.exp(-t*60)}
      const s=c.createBufferSource(),g=c.createGain();g.gain.value=.05;s.buffer=b;s.loop=true;s.connect(g).connect(c.destination);setTimeout(()=>s.start(),14000);setTimeout(()=>s.stop(),40000)}0`,
      true,
    );
    setTimeout(() => w.setPosition(520, 520), 9000);
    setTimeout(() => w.minimize(), 11500);
    setTimeout(() => app.quit(), 47000);
  });
} else {
  const t0 = Date.now(),
    lines = [];
  const log = (...a) => {
    const s = ((Date.now() - t0) / 1000).toFixed(1) + ' ' + a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
    lines.push(s);
    console.log(s);
  };
  const data = path.join(OUT, 'app');
  fs.rmSync(path.join(data, 'data'), { recursive: true, force: true });
  fs.mkdirSync(path.join(data, 'data'), { recursive: true });
  fs.writeFileSync(path.join(data, 'data', 'settings.json'), JSON.stringify({ wakeWord: false, localModel: 'test' }));
  app.setPath('userData', data);
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (name, fn) =>
    handle(name, (event, ...args) => {
      if (/music|seats/.test(JSON.stringify([name, args]).slice(0, 40))) log('call', name, args);
      return fn(event, ...args);
    });
  require(path.join(REPO, 'electron/main.cjs'));
  const W = require(path.join(REPO, 'electron/windows.cjs'));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  app
    .whenReady()
    .then(async () => {
      await wait(5000);
      const her = BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('index.html'));
      const say = (t) => her.webContents.executeJavaScript(`deskcom.call('say', ${JSON.stringify(t)})`);
      const shot = async (n) => fs.writeFileSync(path.join(OUT, n + '.png'), (await her.webContents.capturePage()).toPNG());
      log('display', screen.getPrimaryDisplay().bounds, screen.getPrimaryDisplay().workArea, screen.getPrimaryDisplay().scaleFactor);
      let s = performance.now();
      const list = W.listWindows();
      log(
        'windows listed',
        list.length,
        'ms',
        (performance.now() - s).toFixed(1),
        list.map(({ rect, minimized, maximized }) => [rect, minimized, maximized]),
      );
      const child = spawn(process.execPath, [__filename, '--target'], { cwd: REPO, stdio: 'ignore' });
      await wait(4000);
      const seat = () => {
        const t = W.listWindows().find((x) => {
          const r = screen.screenToDipRect(null, x.rect);
          return Math.abs(r.width - 800) < 20 && Math.abs(r.height - 320) < 60;
        });
        return t ? { ...screen.screenToDipRect(null, t.rect), min: t.minimized } : null;
      };
      await say('sit on the window');
      await wait(2500);
      log('SIT her', her.getBounds(), 'seat', seat());
      await shot('window');
      await wait(4500);
      log('MOVED her', her.getBounds(), 'seat', seat());
      await wait(2500);
      log('MINIMISED her', her.getBounds(), 'seat', seat());
      await shot('minimised');
      await wait(1000);
      await say('sit on the taskbar');
      await wait(1500);
      log('TASKBAR her', her.getBounds());
      await shot('taskbar');
      await say('stand up');
      await wait(1500);
      log('STAND her', her.getBounds());
      log(
        'processes',
        app.getAppMetrics().map((m) => [m.type, m.name, Math.round((m.memory.privateBytes ?? 0) / 1024), m.cpu.percentCPUUsage]),
      );
      await wait(17000);
      await shot('dance');
      log(
        'CPU while listening',
        app.getAppMetrics().map((m) => [m.type, +m.cpu.percentCPUUsage.toFixed(1)]),
      );
      await wait(8000);
      const f = path.join(data, 'data');
      for (const n of fs.readdirSync(f)) if (/log/i.test(n)) log(n, fs.readFileSync(path.join(f, n), 'utf8').slice(-1500));
      fs.writeFileSync(path.join(OUT, 'result.txt'), lines.join('\n'));
      child.kill();
      app.exit(0);
    })
    .catch((e) => {
      log('FAIL', e.stack);
      app.exit(1);
    });
}
