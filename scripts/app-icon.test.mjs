// The app icon files that app.json names: their sizes, a fully opaque iOS icon, and an Android house that stays
// inside the circle every launcher mask keeps. scripts/render-icons.mjs draws them.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';

const repo = new URL('../', import.meta.url);
const expo = JSON.parse(readFileSync(new URL('app.json', repo), 'utf8')).expo;

// Reads an 8-bit, non-interlaced RGB or RGBA PNG (what Chrome writes) into RGBA rows.
function readPng(path) {
  const file = readFileSync(new URL(path, repo));
  assert.deepEqual([...file.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], `${path} is not a PNG`);
  let width = 0;
  let height = 0;
  let channels = 0;
  const data = [];
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at);
    const type = file.toString('ascii', at + 4, at + 8);
    const body = file.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      assert.equal(body[8], 8, `${path}: 8-bit channels`);
      assert.equal(body[12], 0, `${path}: not interlaced`);
      channels = { 2: 3, 6: 4 }[body[9]];
      assert.ok(channels, `${path}: RGB or RGBA`);
    }
    if (type === 'IDAT') data.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * 4);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i += 1) {
      const left = i >= channels ? line[i - channels] : 0;
      const up = previous[i];
      const upLeft = i >= channels ? previous[i - channels] : 0;
      const paeth = () => {
        const p = left + up - upLeft;
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - upLeft)];
        return a <= b && a <= c ? left : b <= c ? up : upLeft;
      };
      const add = [0, left, up, (left + up) >> 1, filter === 4 ? paeth() : 0][filter];
      line[i] = (line[i] + add) & 0xff;
    }
    for (let x = 0; x < width; x += 1) {
      line.copy(pixels, (y * width + x) * 4, x * channels, x * channels + channels);
      if (channels === 3) pixels[(y * width + x) * 4 + 3] = 255;
    }
    previous = line;
  }
  return { width, height, alpha: (x, y) => pixels[(y * width + x) * 4 + 3] };
}

test('app.json names the icon files, and each has the size Expo expects', () => {
  const files = {
    [expo.icon]: 1024,
    [expo.android.adaptiveIcon.foregroundImage]: 1024,
    [expo.android.adaptiveIcon.monochromeImage]: 1024,
    [expo.web.favicon]: 48,
  };
  assert.equal(Object.keys(files).length, 4, 'four different files');
  for (const [path, size] of Object.entries(files)) {
    const png = readPng(path);
    assert.deepEqual([png.width, png.height], [size, size], path);
  }
  assert.match(expo.android.adaptiveIcon.backgroundColor, /^#[0-9A-F]{6}$/i);
});

test('the iOS icon has no see-through pixel', () => {
  const png = readPng(expo.icon);
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) assert.equal(png.alpha(x, y), 255, `transparent at ${x},${y}`);
  }
});

test('the Android house stays inside the safe circle, so no launcher mask cuts it', () => {
  for (const path of [expo.android.adaptiveIcon.foregroundImage, expo.android.adaptiveIcon.monochromeImage]) {
    const png = readPng(path);
    // 66 of the 108 units: the circle in the middle that every mask shape keeps.
    const safe = (png.width * 66) / 108 / 2;
    const middle = png.width / 2;
    let drawn = 0;
    for (let y = 0; y < png.height; y += 1) {
      for (let x = 0; x < png.width; x += 1) {
        if (png.alpha(x, y) === 0) continue;
        drawn += 1;
        assert.ok(Math.hypot(x + 0.5 - middle, y + 0.5 - middle) <= safe, `${path}: drawn at ${x},${y}, outside the safe circle`);
      }
    }
    assert.ok(drawn > png.width * png.height * 0.1, `${path} draws the house`);
    assert.equal(png.alpha(0, 0), 0, `${path}: the corners stay clear for the background color`);
  }
});

test('the splash image is the house on a clear canvas, small enough for the Android 12 splash circle', () => {
  const splash = expo.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen')?.[1];
  assert.ok(splash, 'app.json configures expo-splash-screen');
  assert.ok(splash.imageWidth >= 120 && splash.imageWidth <= 288, `imageWidth ${splash.imageWidth} dp`);
  const png = readPng(splash.image);
  assert.deepEqual([png.width, png.height], [1024, 1024], splash.image);
  // Android 12+ draws the image imageWidth dp wide in the middle of a 288dp canvas and shows only a 192dp circle.
  // iOS shows the whole image, so the house may not be cut on either.
  const visible = (96 / splash.imageWidth) * png.width;
  const middle = png.width / 2;
  let drawn = 0;
  let farthest = 0;
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      if (png.alpha(x, y) === 0) continue;
      drawn += 1;
      farthest = Math.max(farthest, Math.hypot(x + 0.5 - middle, y + 0.5 - middle));
    }
  }
  assert.ok(farthest <= visible, `drawn ${Math.round(farthest)}px from the middle; Android shows ${Math.round(visible)}px`);
  assert.ok(drawn > png.width * png.height * 0.25, 'the house fills the image');
  assert.equal(png.alpha(0, 0), 0, 'the corners stay clear for the background color');
});
