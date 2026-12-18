// Draws the 집모리 app icon and splash image from one SVG description and renders the PNG files app.json names.
// usage: node scripts/render-icons.mjs [--preview <sheet.png>]
// It needs Google Chrome, run headless with a throwaway profile. Set CHROME_PATH when Chrome is not in the default
// Windows place. --preview also writes a sheet that shows the icon on home screens, masked and small, and the splash.
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'assets', 'icon');
const splashPlugin = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')).expo.plugins
  .find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen')?.[1];

// The 포근한 오두막 colors (docs/DECISIONS.md, 디자인 방향).
const color = {
  cream: '#FBF4E9',
  ground: '#EADBC8',
  roof: '#C8643B',
  chimney: '#A84B28',
  walls: '#7A9A7E',
  door: '#8A5A3B',
  knob: '#D9A441',
  light: '#FFE6A8',
  ink: '#3B2A20',
};

// The house on a 600×600 grid: a sage cottage, a terracotta roof, a lit heart window and a wooden door.
const heart = 'M0 40C-10 30-62-2-62-30C-62-50-46-62-30-62C-16-62-6-54 0-44C6-54 16-62 30-62C46-62 62-50 62-30'
  + 'C62-2 10 30 0 40Z';
const door = (bottom) => `M235 ${bottom}V430A65 65 0 0 1 365 430V${bottom}Z`;
const walls = 'M110 560V270L300 110L490 270V560Z';
const roof = 'M50 300L300 85L550 300';
const chimney = '<rect x="400" y="80" width="70" height="150" rx="10"/><rect x="388" y="62" width="94" height="34" rx="12"/>';

function house({ ground = false, mono = false } = {}) {
  if (mono) {
    // Android's themed icon reads only the shape: the window and the door are cut out of one silhouette.
    return `<mask id="cut" maskUnits="userSpaceOnUse" x="0" y="0" width="600" height="620">`
      + `<rect width="600" height="620" fill="#fff"/>`
      + `<path d="${heart}" transform="translate(300 276)" fill="#000"/><path d="${door(590)}" fill="#000"/></mask>`
      + `<g mask="url(#cut)" fill="${color.ink}"><g>${chimney}</g>`
      + `<path d="${walls}" stroke="${color.ink}" stroke-width="24" stroke-linejoin="round"/>`
      + `<path d="${roof}" fill="none" stroke="${color.ink}" stroke-width="70" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  }
  return (ground ? `<ellipse cx="300" cy="582" rx="270" ry="22" fill="${color.ground}"/>` : '')
    + `<g fill="${color.chimney}">${chimney}</g>`
    + `<path d="${walls}" fill="${color.walls}" stroke="${color.walls}" stroke-width="24" stroke-linejoin="round"/>`
    + `<path d="${roof}" fill="none" stroke="${color.roof}" stroke-width="70" stroke-linecap="round" stroke-linejoin="round"/>`
    + `<path d="${heart}" transform="translate(300 276)" fill="${color.light}"/>`
    + `<path d="${door(572)}" fill="${color.door}"/><circle cx="338" cy="497" r="10" fill="${color.knob}"/>`;
}

// The drawn house spans x 15–585 and y 62–604; its middle goes to the middle of a 1024 canvas.
function placed(scale, options) {
  return `<g transform="translate(512 512) scale(${scale}) translate(-300 -333)">${house(options)}</g>`;
}

function svg(size, body, background = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">`
    + `${background}${body}</svg>`;
}

const square = `<rect width="1024" height="1024" fill="${color.cream}"/>`;
const rounded = `<rect width="1024" height="1024" rx="228" fill="${color.cream}"/>`;

// iOS fills the whole square (no transparency) and rounds the corners itself. Android shows the middle 72 of 108
// units of the adaptive foreground and keeps the middle 66 safe from every mask, so the house there is smaller.
// The splash image is the house alone on a clear canvas; the splash background color comes from app.json. Android 12+
// cuts the splash image to a circle, so the house fills the canvas but stays round enough to fit (app-icon.test.mjs).
const icons = [
  { file: 'icon.png', size: 1024, svg: svg(1024, placed(1.18, { ground: true }), square) },
  { file: 'adaptive-icon.png', size: 1024, svg: svg(1024, placed(0.92)) },
  { file: 'monochrome-icon.png', size: 1024, svg: svg(1024, placed(0.92, { mono: true })) },
  { file: 'favicon.png', size: 48, svg: svg(48, placed(1.3), rounded) },
  { file: 'splash-icon.png', size: 1024, svg: svg(1024, placed(1.4)) },
];

function launch() {
  const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const profile = mkdtempSync(join(tmpdir(), 'zipmori-icons-'));
  const port = 9334;
  const proc = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
  return { port, proc, profile };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connect(port) {
  let targets;
  for (let i = 0; i < 50 && !targets; i += 1) {
    try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(200); }
  }
  if (!targets) throw new Error('Chrome did not start. Set CHROME_PATH to chrome.exe.');
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));
  let id = 0;
  const pending = new Map();
  const waiters = new Map();
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method && waiters.has(msg.method)) { waiters.get(msg.method)(); waiters.delete(msg.method); }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    id += 1;
    pending.set(id, (msg) => (msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  const once = (method) => new Promise((resolve) => waiters.set(method, resolve));
  return { ws, send, once };
}

async function shoot(cdp, url, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const loaded = cdp.once('Page.loadEventFired');
  await cdp.send('Page.navigate', { url });
  await loaded;
  await sleep(200);
  const { data } = await cdp.send('Page.captureScreenshot', {
    format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 },
  });
  return Buffer.from(data, 'base64');
}

const dataUrl = (type, body) => `data:${type};charset=utf-8;base64,${Buffer.from(body).toString('base64')}`;

function previewHtml() {
  const png = (file) => `data:image/png;base64,${readFileSync(join(out, file)).toString('base64')}`;
  const ios = (size) => `<img src="${png('icon.png')}" style="width:${size}px;height:${size}px;border-radius:${size * 0.2237}px">`;
  // Android draws the adaptive foreground 1.5 times the mask so that only its middle two thirds show.
  const android = (size, mask) => `<div style="width:${size}px;height:${size}px;border-radius:${mask};overflow:hidden;`
    + `background:${color.cream};position:relative"><img src="${png('adaptive-icon.png')}" style="position:absolute;`
    + `width:${size * 1.5}px;height:${size * 1.5}px;left:${-size / 4}px;top:${-size / 4}px"></div>`;
  const themed = (size, bg, fg) => `<div style="width:${size}px;height:${size}px;border-radius:50%;overflow:hidden;`
    + `background:${bg};position:relative"><div style="position:absolute;width:${size * 1.5}px;height:${size * 1.5}px;`
    + `left:${-size / 4}px;top:${-size / 4}px;background:${fg};-webkit-mask:url(${png('monochrome-icon.png')}) center/contain no-repeat"></div></div>`;
  // A 393-point-wide phone, 150px here. iOS draws the image imageWidth points wide. Android puts it imageWidth dp
  // wide on a 288dp canvas and shows only the middle 192dp circle.
  const phone = (inner) => `<div style="width:150px;height:300px;border-radius:22px;background:${splashPlugin.backgroundColor};`
    + `display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 3px #3B2A20">${inner}</div>`;
  const point = 150 / 393;
  const splashIos = phone(`<img src="${png('splash-icon.png')}" style="width:${splashPlugin.imageWidth * point}px">`);
  const splashAndroid = phone(`<div style="width:${192 * point}px;height:${192 * point}px;border-radius:50%;overflow:hidden;`
    + `display:flex;align-items:center;justify-content:center"><img src="${png('splash-icon.png')}" `
    + `style="flex:none;width:${splashPlugin.imageWidth * point}px"></div>`);
  const label = (text) => `<div style="font:13px sans-serif;color:#7A6557;margin-top:6px">${text}</div>`;
  const cell = (inner, text) => `<div style="display:flex;flex-direction:column;align-items:center">${inner}${label(text)}</div>`;
  const row = (bg, cells) => `<div style="display:flex;gap:28px;align-items:flex-end;padding:24px;background:${bg};border-radius:16px">${cells.join('')}</div>`;
  return `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#fff;display:flex;flex-direction:column;gap:16px">`
    + row('#F1ECE4', [cell(ios(180), 'iOS 180'), cell(ios(120), '120'), cell(ios(60), '60'), cell(ios(40), '40'),
      cell(ios(29), '29'), cell(`<img src="${png('favicon.png')}" style="width:32px;height:32px">`, 'web 32')])
    + row('#1F2421', [cell(ios(120), 'iOS 다크 배경'), cell(android(120, '50%'), 'Android 원'),
      cell(android(120, '30%'), '둥근 사각'), cell(android(120, '0'), '사각'), cell(android(60, '50%'), '60')])
    + row('#E9EEF3', [cell(themed(120, '#DCE7D9', '#2E4A33'), '테마 아이콘(밝게)'), cell(themed(120, '#24302A', '#C9DCC6'), '테마 아이콘(어둡게)'),
      cell(android(120, '50%'), 'Android 원')])
    + row('#F1ECE4', [cell(splashIos, '스플래시 iOS'), cell(splashAndroid, '스플래시 Android 12+')])
    + `</body></html>`;
}

async function main() {
  const previewAt = process.argv.indexOf('--preview');
  const preview = previewAt > -1 ? process.argv[previewAt + 1] : null;
  const chrome = launch();
  try {
    const cdp = await connect(chrome.port);
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    for (const icon of icons) {
      writeFileSync(join(out, icon.file), await shoot(cdp, dataUrl('image/svg+xml', icon.svg), icon.size, icon.size));
      console.log(`wrote assets/icon/${icon.file} (${icon.size}×${icon.size})`);
    }
    if (preview) {
      writeFileSync(preview, await shoot(cdp, dataUrl('text/html', previewHtml()), 1000, 1060));
      console.log(`wrote ${preview}`);
    }
    cdp.ws.close();
  } finally {
    chrome.proc.kill();
    await sleep(500);
    try { rmSync(chrome.profile, { recursive: true, force: true }); } catch { /* Chrome may still hold files */ }
  }
}

await main();
