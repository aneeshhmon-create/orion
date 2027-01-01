// Fetches captions from your own computer and saves them in your Orion, because YouTube often refuses Cloudflare's
// addresses. Each video is fetched once; Orion then shows its captions on every device.
//   npm run captions install     asks for your Orion address and password, then checks every 10 minutes (systemd)
//   npm run captions             one round now
//   npm run captions status      how many videos have captions
//   npm run captions uninstall   stops it and removes the password from this computer
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { askPlayer } from '../functions/api/stream.js';
import { isAuto, pickTracks, slimJson3, trackLabel } from '../lib/captions.js';

const CONF_HOME = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
const DIR = join(CONF_HOME, 'orion'), CONF = join(DIR, 'captions.json'), PAUSE = join(DIR, 'captions-pause');
const UNITS = join(CONF_HOME, 'systemd', 'user'), UNIT = 'orion-captions';
const PER_RUN = 25, GAP_MS = Number(process.env.ORION_GAP_MS || 4000), PAUSE_MS = 2 * 3600000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const die = (msg) => { console.error(msg); process.exit(1); };
class Refused extends Error {}

function site({ url, password }) {
  return async (path, body) => {
    const r = await fetch(url + '/api' + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { authorization: 'Bearer ' + password, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body && JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) throw new Error('Orion did not accept the password. Run: npm run captions install');
    if (!r.ok) throw new Error(`Orion answered ${r.status}: ${d.error || 'no details'}`);
    return d;
  };
}

// [] = this video has no captions. Throws Refused when YouTube is turning this computer away.
async function captionsOf(id, langs) {
  const d = await askPlayer(id);
  if (!d) throw new Refused('no answer');
  const st = d.playabilityStatus || {};
  if (st.status === 'LOGIN_REQUIRED' && /bot/i.test(st.reason || '')) throw new Refused(st.reason);
  const list = d.captions?.playerCaptionsTracklistRenderer;
  const out = [];
  for (const t of pickTracks(list?.captionTracks, langs, list?.audioTracks?.[list.defaultAudioTrackIndex || 0]?.defaultCaptionTrackIndex)) {
    const u = new URL(t.baseUrl);
    if (!/(^|\.)youtube\.com$/.test(u.hostname)) continue;
    u.searchParams.set('fmt', 'json3');
    const r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(30000) });
    const body = r.ok ? await r.text() : '';
    if (!body) throw new Refused('caption text: HTTP ' + r.status);
    const text = slimJson3(JSON.parse(body));
    if (text) out.push({ lang: t.languageCode, label: trackLabel(t), auto: isAuto(t), text });
  }
  return out;
}

function config() {
  try { return JSON.parse(readFileSync(CONF, 'utf8')); } catch { return die('Not set up yet. Run: npm run captions install'); }
}

async function run() {
  const conf = config(), orion = site(conf);
  let until = 0; try { until = Number(readFileSync(PAUSE, 'utf8')); } catch { /* not paused */ }
  if (until > Date.now()) return console.log(`YouTube turned this computer away; trying again after ${new Date(until).toLocaleTimeString()}.`);
  const q = await orion('/captions-sync');
  if (q.gone.length) await orion('/captions-sync', { drop: q.gone });
  let saved = 0, none = 0, failed = 0;
  for (const { id, tries } of q.todo.slice(0, PER_RUN)) {
    if (saved + none + failed) await sleep(GAP_MS * (0.75 + Math.random() / 2));       // no hurry: be a quiet visitor
    let tracks;
    try { tracks = await captionsOf(id, conf.langs); } catch (e) {
      if (!(e instanceof Refused)) { failed++; console.log(`${id}: ${e.message}`); continue; }
      writeFileSync(PAUSE, String(Date.now() + PAUSE_MS), { mode: 0o600 });
      console.log(`YouTube turned this computer away (${e.message}). Pausing for two hours.`);
      break;
    }
    await orion('/captions-sync', { id, tries, tracks });
    if (tracks.length) saved++; else none++;
  }
  console.log(`Saved ${saved}, without captions ${none}, failed ${failed}. Still waiting: ${q.waiting - saved - none}.`);
}

async function status() {
  const q = await site(config())('/captions-sync');
  console.log(`${q.saved} of ${q.total} videos have saved captions, ${q.none} have none on YouTube, ${q.waiting} are waiting.`);
}

async function ask(questions) {
  let quiet = false;
  const out = new Writable({ write(chunk, _e, done) { if (!quiet) process.stdout.write(chunk); done(); } });
  const rl = createInterface({ input: process.stdin, output: out, terminal: !!process.stdin.isTTY });
  const lines = rl[Symbol.asyncIterator](), answers = [];
  for (const { text, hidden } of questions) {
    process.stdout.write(text); quiet = !!hidden;
    answers.push(((await lines.next()).value || '').trim());
    if (hidden) { quiet = false; process.stdout.write('\n'); }
  }
  rl.close();
  return answers;
}

const systemctl = (...a) => spawnSync('systemctl', ['--user', ...a], { encoding: 'utf8' });

async function install() {
  const [addr, password, langs] = await ask([
    { text: 'Your Orion address (for example orion.example.com): ' },
    { text: 'Your Orion password (nothing shows while you type): ', hidden: true },
    { text: 'Caption languages, separated by commas [en]: ' }]);
  let url; try { url = new URL(/^https?:\/\//.test(addr) ? addr : 'https://' + addr); } catch { die('That address does not look right.'); }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) die('The address must start with https:// so the password is not sent in the open.');
  const conf = { url: url.origin, password, langs: (langs || 'en').split(',').map((x) => x.trim()).filter((x) => /^[A-Za-z0-9-]{2,20}$/.test(x)).slice(0, 5) };
  if (!conf.langs.length) conf.langs = ['en'];
  const q = await site(conf)('/captions-sync').catch((e) => die(e.message));
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  rmSync(CONF, { force: true });                                  // a fresh file, so it is private from the start
  writeFileSync(CONF, JSON.stringify(conf, null, 2) + '\n', { mode: 0o600 });
  console.log(`Connected: ${q.waiting} of ${q.total} videos need captions.`);

  const quote = (x) => '"' + x.replace(/[\\"]/g, '\\$&').replace(/%/g, '%%').replace(/\$/g, '$$$$') + '"';
  mkdirSync(UNITS, { recursive: true });
  writeFileSync(join(UNITS, UNIT + '.service'), `[Unit]\nDescription=Fetch captions for Orion\n\n[Service]\nType=oneshot\nNice=10\nExecStart=${quote(process.execPath)} ${quote(fileURLToPath(import.meta.url))} run\n`);
  writeFileSync(join(UNITS, UNIT + '.timer'), '[Unit]\nDescription=Fetch captions for Orion every 10 minutes\n\n[Timer]\nOnActiveSec=5s\nOnStartupSec=2min\nOnUnitInactiveSec=10min\nRandomizedDelaySec=30\n\n[Install]\nWantedBy=timers.target\n');
  systemctl('daemon-reload');
  const r = systemctl('enable', '--now', UNIT + '.timer');
  if (r.error || r.status) die('The details are saved, but the timer could not be started:\n' + (r.error?.message || r.stderr) + '\nRun "npm run captions" by hand, or from cron.');
  console.log('Done. It starts now and then checks every 10 minutes while you are logged in.\nSee how far it is with: npm run captions status');
}

function uninstall() {
  systemctl('disable', '--now', UNIT + '.timer');
  for (const f of [join(UNITS, UNIT + '.timer'), join(UNITS, UNIT + '.service'), CONF, PAUSE]) rmSync(f, { force: true });
  systemctl('daemon-reload');
  console.log('Stopped, and the password is removed from this computer. Captions already saved stay in Orion.');
}

const jobs = { run, status, install, uninstall };
const job = jobs[process.argv[2] || 'run'];
if (!job) die('Use: npm run captions [install | status | uninstall]');
try { await job(); } catch (e) { die(e.cause?.message ? `${e.message}: ${e.cause.message}` : e.message); }
