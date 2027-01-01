/**
 * Forte Companion page. Seven sections behind a hash router, named as on the
 * phone: Overview, Lifts, Sessions, Muscles, Body, Blood, Ask. Setup (pairing
 * and which AI) lives in the backup menu in the header. At phone width the
 * sections fold into the phone's tabs: Today, Log, You, Ask.
 *
 * Every number is calculated by the helper with the app's own analysis code;
 * this file only draws it. Everything from the backup is escaped before it
 * reaches the page. Read-only: nothing here changes the backup.
 */
import { figure } from './body-map.js';

const NAV = [
  ['overview', 'Overview'],
  ['lifts', 'Lifts'],
  ['sessions', 'Sessions'],
  ['muscles', 'Muscles'],
  ['body', 'Body'],
  ['blood', 'Blood'],
  ['ask', 'Ask'],
];
/** The phone's tabs, for the narrow layout: label, icon, first section, sections inside. */
const PHONE_TABS = [
  ['Today', 'home', 'overview', ['overview']],
  ['Log', 'book', 'lifts', ['lifts', 'sessions', 'muscles']],
  ['You', 'user', 'body', ['body', 'blood']],
  ['Ask', 'message', 'ask', ['ask']],
];
/** Links from before the redesign keep working. */
const OLD = { home: 'overview', training: 'lifts', health: 'blood', ai: 'ask' };

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const $ = (sel) => document.querySelector(sel);
const one = (n) => (Math.round(n * 10) / 10).toString();

const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(`forte.${key}`);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      if (value == null) localStorage.removeItem(`forte.${key}`);
      else localStorage.setItem(`forte.${key}`, JSON.stringify(value));
    } catch {
      /* private window: preferences just don't persist */
    }
  },
};

let data = null; // /api/analysis
let dataError = null;
let providers = null; // /api/providers
let sync = null; // /api/sync: pairing QR and the last backup received over Wi-Fi
let showPairing = false;
// The conversation lives for the life of the page, across sections.
const chat = { id: null, createdAt: 0, messages: [], busy: false, brief: null, healthIds: new Set(), healthOk: false, draft: '' };
let chats = null; // /api/chats: saved conversations, newest first
let chatsLoading = false;

function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 1800);
}

// ------------------------------------------------------------------ loading

async function loadData() {
  $('#source').textContent = 'Loading…';
  try {
    const res = await fetch('/api/analysis');
    const body = await res.json();
    if (!res.ok) {
      data = null;
      dataError = body.error ?? 'Could not read the backup.';
      $('#source').textContent = 'No backup';
    } else {
      data = body;
      dataError = null;
      $('#source').textContent = `${body.sample ? 'Sample' : 'Backup'} · ${new Date(body.exportedAt).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })}`;
    }
  } catch {
    data = null;
    dataError = 'The companion helper is not running. Start it with run.bat.';
    $('#source').textContent = 'Offline';
  }
  $('#syncDot').classList.toggle('off', !data);
}

async function loadSync() {
  try {
    sync = await (await fetch('/api/sync')).json();
  } catch {
    sync = null;
  }
}

const when = (t) =>
  new Date(t).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function loadProviders() {
  try {
    providers = (await (await fetch('/api/providers')).json()).providers;
  } catch {
    providers = [];
  }
}

/** The chosen model of a provider that offers a choice (Claude, offline), as { id, label }. */
function modelOf(p) {
  if (!p?.models?.length) return null;
  // Offline models were saved under 'model' before Claude had a choice too.
  const saved = store.get(`model.${p.id}`, null) ?? (p.id === 'ollama' ? store.get('model', null) : null);
  return p.models.find((m) => m.id === saved) ?? p.models[0];
}

/** The AI in use: the saved choice if it's ready, else the first that is. */
function currentProvider() {
  const list = providers ?? [];
  const saved = list.find((p) => p.id === store.get('provider', null) && p.available);
  return saved ?? list.find((p) => p.available) ?? null;
}

// ------------------------------------------------------------------ pieces

function empty(title, body) {
  return `<section class="section"><h2>${esc(title)}</h2><p class="muted" style="margin-top:6px">${esc(body)}</p>
    <a class="btn" href="#/setup" style="margin-top:14px">Open setup</a></section>`;
}

function section(title, inner, right = '') {
  return `<section class="section"><div class="head"><h2>${esc(title)}</h2>${right}</div>${inner}</section>`;
}

function spark(values, cls = 'spark') {
  if (!values || values.length < 2) return '';
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const wide = cls.includes('wide');
  const W = wide ? 400 : 96;
  const H = wide ? 56 : 26;
  const x = (i) => 3 + (i / (values.length - 1)) * (W - 6);
  const y = (v) => H - 3 - ((v - lo) / (hi - lo || 1)) * (H - 6);
  const last = values.length - 1;
  return `<svg class="${cls}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${values
    .map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`)
    .join(' ')}"/>${wide ? '' : `<circle cx="${x(last).toFixed(1)}" cy="${y(values[last]).toFixed(1)}" r="2.4"/>`}</svg>`;
}

function lineChart(points, label, fmt = (v) => v.toFixed(1)) {
  if (points.length < 2) return '<p class="muted">The chart appears after two readings.</p>';
  const W = 640;
  const H = 220;
  const pad = { l: 50, r: 14, t: 14, b: 30 };
  const vals = points.map((p) => p.value);
  const lo = Math.floor(Math.min(...vals) - 0.5);
  const hi = Math.ceil(Math.max(...vals) + 0.5);
  const x = (i) => pad.l + (i / (points.length - 1)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - lo) / (hi - lo || 1)) * (H - pad.t - pad.b);
  const ticks = [lo, (lo + hi) / 2, hi];
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
    ${ticks.map((t) => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}"/><text x="${pad.l - 8}" y="${y(t) + 4}" text-anchor="end">${fmt(t)}</text>`).join('')}
    <path class="line" d="${points.map((p, i) => `${i ? 'L' : 'M'}${x(i)} ${y(p.value)}`).join(' ')}"/>
    ${points.map((p, i) => `<circle class="pt ${i === points.length - 1 ? 'last' : ''}" cx="${x(i)}" cy="${y(p.value)}" r="${i === points.length - 1 ? 5 : 3.5}"><title>${esc(p.date)}: ${esc(p.label ?? fmt(p.value))}</title></circle>`).join('')}
    <text x="${pad.l}" y="${H - 8}">${esc(points[0].date)}</text>
    <text x="${W - pad.r}" y="${H - 8}" text-anchor="end">${esc(points[points.length - 1].date)}</text>
  </svg>`;
}

/** Where a value sits against the lab's range. Neutral on purpose: arithmetic, not a judgement. */
function rangeBar(num, low, high) {
  if (num == null || (low == null && high == null)) return '';
  let min;
  let max;
  if (low != null && high != null && high > low) {
    const span = high - low;
    min = low - span / 2;
    max = high + span / 2;
  } else if (high != null) {
    min = 0;
    max = high * 2;
  } else {
    min = low / 2;
    max = low * 2;
  }
  if (!(max > min)) return '';
  const at = (v) => Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100));
  const from = low != null ? at(low) : 0;
  const to = high != null ? at(high) : 100;
  return `<span class="range" aria-hidden="true"><span class="band" style="left:${from}%;width:${Math.max(2, to - from)}%"></span><span class="tick" style="left:calc(${at(num)}% - 1.5px)"></span></span>`;
}

/** Underline tabs for the sections inside Log and You, shown only at phone width. */
function subtabs(name) {
  const tab = PHONE_TABS.find(([, , , inside]) => inside.includes(name));
  if (!tab || tab[3].length < 2) return '';
  return `<nav class="subtabs" aria-label="${esc(tab[0])}">${tab[3]
    .map((id) => `<a href="#/${id}" class="${id === name ? 'on' : ''}">${esc(NAV.find(([n]) => n === id)[1])}</a>`)
    .join('')}</nav>`;
}

// ------------------------------------------------------------------ overview

function overview(host) {
  if (!data) return (host.innerHTML = empty('No backup yet', dataError ?? '')), 'Overview';
  const l = data.last;
  const days = data.days ?? [];
  host.innerHTML = `
    ${data.sample ? '<p class="lede">Showing the invented sample. Pair your phone from Setup, in the backup menu above, to see your own training.</p>' : ''}
    <div class="facts">${data.stats.map((s) => `<div><span class="label">${esc(s.label)}</span><b>${esc(s.value)}</b><span class="sub">${esc(s.sub)}</span></div>`).join('')}</div>

    <div class="grid2" style="margin-top:32px">
      <div class="stack">
        ${section('Last two weeks', `<div class="weeks">${days
          .map(
            (d) => `<div class="d${d.today ? ' today' : ''}${d.future ? ' future' : ''}"><div class="n"><span>${esc(d.day)}</span><b>${d.date}</b></div>
              ${d.sessions.map((s) => `<div class="s">${esc(s.name)}<small>${esc(s.volume)}</small></div>`).join('')}</div>`,
          )
          .join('')}</div>`)}
        ${section(
          'Lifts',
          liftsTable(data.lifts.slice(0, 8), true),
          data.lifts.length > 8 ? `<a class="textbtn" href="#/lifts">All ${data.lifts.length}</a>` : '',
        )}
      </div>
      <div class="stack">
        ${l ? section('Last session', `<div class="rows"><div class="r"><div class="main"><b>${esc(l.name)}</b><small>${esc(l.date)} · ${esc(l.duration)} · ${l.sets} sets${l.effort ? ` · ${esc(l.effort)}` : ''}</small>
            ${l.usual ? `<small>${esc(l.usual)}</small>` : ''}</div><span class="val">${esc(l.volume)}</span></div></div>
            <p style="margin-top:12px"><a class="textbtn" href="#/ask?ctx=session">Ask about this session</a></p>`) : ''}
        ${section('Noticed', data.insights.length ? `<div class="rows">${data.insights.map((f) => `<div class="r"><div class="main"><span class="label">${esc(f.title)} · ${esc(f.span)}</span>${f.exercise ? `<div><b>${esc(f.exercise)}</b></div>` : ''}<div class="muted" style="font-size:14px">${esc(f.text)}</div></div></div>`).join('')}</div>` : '<p class="muted">Nothing stands out yet.</p>')}
        ${data.records.length ? section('Records', `<div class="rows">${data.records.map((r) => `<div class="r"><div class="main">${esc(r.name)}<small>${esc(r.detail)}</small></div><span class="val">${esc(r.value)}</span></div>`).join('')}</div>`) : ''}
        ${data.muscles ? section('Muscles · 4 weeks', `<a href="#/muscles" style="text-decoration:none">${miniMap()}</a>`) : ''}
      </div>
    </div>`;
  return 'Overview';
}

// ------------------------------------------------------------------ lifts

function liftsTable(lifts, compact = false) {
  if (!lifts.length) return '<p class="muted">No lifts in the last 8 weeks.</p>';
  return `<div class="table-wrap"><table><thead><tr><th>Exercise</th>${compact ? '' : '<th class="num">Then</th>'}<th class="num">Latest</th><th>Trend</th><th class="num">Next target</th>${compact ? '' : '<th class="num">Avg rest</th><th class="num">Sessions</th>'}</tr></thead><tbody>
    ${lifts
      .map(
        (x) => `<tr class="click" data-lift="${esc(x.id)}"><td>${esc(x.name)}</td>${compact ? '' : `<td class="num mut">${esc(x.then)}</td>`}<td class="num ${x.up ? 'up' : ''}">${esc(x.latest)}</td><td>${spark(x.trend)}</td>
      <td class="num" title="${esc(x.targetWhy ?? '')}">${esc(x.target ?? '—')}</td>${compact ? '' : `<td class="num mut">${esc(x.rest)}</td><td class="num mut">${x.sessions}</td>`}</tr>`,
      )
      .join('')}
  </tbody></table></div>`;
}

function lifts(host, params) {
  if (!data) return (host.innerHTML = empty('No backup yet', dataError ?? '')), 'Lifts';
  const lift = params.get('id') && data.lifts.find((x) => x.id === params.get('id'));
  if (lift) {
    const pts = lift.points ?? [];
    host.innerHTML = `${subtabs('lifts')}
      <p><a class="textbtn" href="#/lifts">All lifts</a></p>
      <h2 style="font-size:24px;margin-top:8px">${esc(lift.name)}</h2>
      <p class="muted">${esc(lift.muscle ?? '')}</p>
      <div class="facts" style="margin-top:20px">
        <div><span class="label">Latest top set</span><b class="${lift.up ? 'up' : ''}">${esc(lift.latest)}</b><span class="sub">from ${esc(lift.then)}</span></div>
        <div><span class="label">Next target</span><b>${esc(lift.target ?? '—')}</b><span class="sub">${esc(lift.targetWhy ?? '')}</span></div>
        <div><span class="label">Average rest</span><b>${esc(lift.rest)}</b><span class="sub">between sets</span></div>
        <div><span class="label">Sessions</span><b>${lift.sessions}</b><span class="sub">last 8 weeks</span></div>
      </div>
      ${section('Estimated best, by session', lineChart(pts.map((p) => ({ date: p.date, value: p.value, label: p.top })), `${lift.name} over time`, (v) => String(Math.round(v))))}
      ${section('Sessions', `<div class="table-wrap"><table><thead><tr><th>Date</th><th class="num">Top set</th><th>Sets</th></tr></thead><tbody>${[...pts]
        .reverse()
        .map((p) => `<tr><td class="mut">${esc(p.date)}</td><td class="num">${esc(p.top)}</td><td class="mono" style="white-space:normal">${esc(p.sets)}</td></tr>`)
        .join('')}</tbody></table></div>`)}
      <p style="margin-top:20px"><a class="textbtn" href="#/ask?ctx=period">Ask about the last 8 weeks</a></p>`;
    return 'Lifts';
  }
  host.innerHTML = `${subtabs('lifts')}<p class="lede">Every lift trained in the last 8 weeks, most recent first. Choose one to see its sessions.</p>
    ${section('Lifts · 8 weeks', liftsTable(data.lifts))}`;
  return 'Lifts';
}

// ------------------------------------------------------------------ sessions

let openSession = null;

/** Skipped, partial and extra exercises, as on the phone. Nothing when the plan was done or not recorded. */
function planNote(plan) {
  if (!plan) return '';
  return `<div style="margin-top:12px"><span class="label">Against the plan · ${esc(plan.counts)}</span>
    ${plan.lines.map((x) => `<div><b>${esc(x.label)}:</b> <span class="muted">${esc(x.text)}</span></div>`).join('')}</div>`;
}

function sessions(host) {
  if (!data) return (host.innerHTML = empty('No backup yet', dataError ?? '')), 'Sessions';
  host.innerHTML = `${subtabs('sessions')}<p class="lede">The last ${data.sessions.length} workouts. Choose one to see what was done.</p>
    ${section('Recent sessions', `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Workout</th><th class="num">Time</th><th class="num">Sets</th><th class="num">Volume</th><th>Effort</th></tr></thead><tbody>
      ${data.sessions
        .map((s, i) => {
          const open = openSession === i;
          const row = `<tr class="click${open ? ' open' : ''}" data-session="${i}" aria-expanded="${open}"><td class="mut">${esc(s.date)}</td><td>${esc(s.name)}${s.note ? ' <i class="ti ti-note faint" title="Has a note"></i>' : ''}</td><td class="num mut">${esc(s.duration)}</td><td class="num mut">${s.sets}</td><td class="num">${esc(s.volume)}</td><td class="mut">${esc(s.effort ?? '—')}</td></tr>`;
          const detail = open
            ? `<tr class="detail"><td colspan="6"><div class="rows" style="margin-top:4px">${(s.exercises ?? [])
                .map((e) => `<div class="r"><div class="main">${esc(e.name)}</div><span class="val" style="white-space:normal;text-align:right">${esc(e.sets)}</span></div>`)
                .join('')}</div>${planNote(s.plan)}${s.note ? `<p class="muted" style="margin-top:10px">${esc(s.note)}</p>` : ''}</td></tr>`
            : '';
          return row + detail;
        })
        .join('')}
    </tbody></table></div>`)}
    <p style="margin-top:20px"><a class="textbtn" href="#/ask?ctx=session">Ask about the last session</a></p>`;
  host.querySelectorAll('[data-session]').forEach((el) =>
    el.addEventListener('click', () => {
      const i = Number(el.dataset.session);
      openSession = openSession === i ? null : i;
      render();
    }),
  );
  return 'Sessions';
}

// ------------------------------------------------------------------ muscles

const PERIODS = [4, 8, 12];
let selectedMuscle = null;

/** Totals over the chosen period, ranked, with a 0–5 shade level each. */
function muscleStats(weeks) {
  const m = data.muscles;
  const n = Math.min(weeks, m.weeks.length);
  const rows = m.rows.map((r) => {
    const span = r.weekly.slice(-n);
    const total = span.reduce((a, b) => a + b, 0);
    return { ...r, span, total, perWeek: total / n };
  });
  const max = Math.max(...rows.map((r) => r.total), 0);
  for (const r of rows) r.level = r.total <= 0 || max <= 0 ? 0 : Math.max(1, Math.ceil((r.total / max) * 5));
  return { rows: rows.sort((a, b) => b.total - a.total), max, weeks: m.weeks.slice(-n), n };
}

function maps(stats, selected) {
  const levels = Object.fromEntries(stats.rows.map((r) => [r.id, r.level]));
  const labels = Object.fromEntries(stats.rows.map((r) => [r.id, `${r.label}: ${one(r.perWeek)} sets a week`]));
  const sex = data.body?.sex;
  return `${figure('front', levels, labels, selected, sex)}${figure('back', levels, labels, selected, sex)}`;
}

function miniMap() {
  if (!data?.muscles) return '';
  return `<div class="figures mini">${maps(muscleStats(4), null)}</div>`;
}

function muscles(host) {
  if (!data) return (host.innerHTML = empty('No backup yet', dataError ?? '')), 'Muscles';
  const weeks = store.get('bodyWeeks', 4);
  const stats = muscleStats(weeks);
  const trained = stats.rows.filter((r) => r.total > 0);
  if (!selectedMuscle || !stats.rows.find((r) => r.id === selectedMuscle)) selectedMuscle = trained[0]?.id ?? stats.rows[0].id;
  const sel = stats.rows.find((r) => r.id === selectedMuscle);
  const least = [...stats.rows].reverse().slice(0, 5);
  const maxCell = Math.max(...stats.rows.flatMap((r) => r.span), 0);
  const cellLevel = (v) => (v <= 0 || maxCell <= 0 ? 0 : Math.max(1, Math.ceil((v / maxCell) * 5)));

  host.innerHTML = `${subtabs('muscles')}
    <div class="seg" style="max-width:320px;margin-bottom:24px">${PERIODS.map((p) => `<button data-weeks="${p}" class="${p === weeks ? 'on' : ''}">${p} weeks</button>`).join('')}</div>

    <div class="bodygrid">
      <div>
        <div class="figures">${maps(stats, selectedMuscle)}</div>
        <div class="legend"><span>Less</span>${[1, 2, 3, 4, 5].map((l) => `<i class="sw l${l}"></i>`).join('')}<span>More</span><i class="sw l0" style="margin-left:14px"></i><span>None</span></div>
      </div>

      <div class="stack">
        <section class="section">
          <div class="head"><h2>${esc(sel.label)}</h2><span class="tag">${sel.total ? `#${stats.rows.indexOf(sel) + 1} of ${stats.rows.length}` : 'Not trained'}</span></div>
          <div class="kpis">
            <div><b>${one(sel.perWeek)}</b><span>sets a week</span></div>
            <div><b>${one(sel.total)}</b><span>sets in ${stats.n} weeks</span></div>
            <div><b>${sel.daysSince == null ? '—' : sel.daysSince === 0 ? 'Today' : `${sel.daysSince}d`}</b><span>since trained</span></div>
          </div>
          ${spark(sel.span, 'spark wide')}
          <div class="rows" style="margin-top:12px">${sel.exercises.length ? sel.exercises.map((e) => `<div class="r"><div class="main">${esc(e.name)}</div><span class="faint">${e.sets} sets${e.primary ? '' : ' · helper'}</span></div>`).join('') : '<div class="r faint">No exercises for it in the last 12 weeks.</div>'}</div>
        </section>
        ${section('Most trained', `<div class="bars">${trained.slice(0, 5).map((r) => `<button class="barrow" data-muscle="${r.id}"><span>${esc(r.label)}</span><div class="bar"><i style="width:${Math.max(3, (r.total / stats.max) * 100)}%"></i></div><b>${one(r.perWeek)}</b></button>`).join('') || '<p class="muted">Nothing yet.</p>'}</div>`)}
        ${section('Least attention', `<div class="bars">${least.map((r) => `<button class="barrow" data-muscle="${r.id}"><span>${esc(r.label)}</span><div class="bar"><i style="width:${r.total ? Math.max(3, (r.total / stats.max) * 100) : 0}%"></i></div><b class="${r.total ? '' : 'neg'}">${r.total ? one(r.perWeek) : r.daysSince == null ? 'never' : `${r.daysSince}d`}</b></button>`).join('')}</div>`)}
      </div>
    </div>

    ${section('Sets per week', `<div class="table-wrap"><table class="heat"><thead><tr><th></th>${stats.weeks.map((w) => `<th>${esc(w)}</th>`).join('')}<th class="num">Avg</th></tr></thead><tbody>
      ${stats.rows.map((r) => `<tr><td><button class="link" data-muscle="${r.id}">${esc(r.label)}</button></td>${r.span.map((v, i) => `<td><span class="cell l${cellLevel(v)}" title="${esc(r.label)} · week of ${esc(stats.weeks[i])}: ${one(v)} sets">${v ? one(v) : ''}</span></td>`).join('')}<td class="num">${one(r.perWeek)}</td></tr>`).join('')}
      </tbody></table></div><p class="note">Helper muscles count half a set.</p>`)}`;

  host.querySelectorAll('[data-weeks]').forEach((el) =>
    el.addEventListener('click', () => {
      store.set('bodyWeeks', Number(el.dataset.weeks));
      render();
    }),
  );
  host.querySelectorAll('[data-muscle]').forEach((el) =>
    el.addEventListener('click', () => {
      selectedMuscle = el.dataset.muscle;
      render();
    }),
  );
  return 'Muscles';
}

// ------------------------------------------------------------------ body

function body(host) {
  if (!data) return (host.innerHTML = empty('No backup yet', dataError ?? '')), 'Body';
  const b = data.body;
  if (!b.weights.length && !b.height && !b.tape.length) {
    host.innerHTML = `${subtabs('body')}${section('Nothing logged yet', '<p class="muted">Log a weigh-in or a measurement in the app under You, and it shows here after the next backup.</p>')}`;
    return 'Body';
  }
  host.innerHTML = `${subtabs('body')}<div class="grid2">
      ${section(
        'Weight',
        `<div style="display:flex;align-items:baseline;gap:14px;flex-wrap:wrap;margin-bottom:8px"><span class="mono" style="font-size:32px;font-weight:500">${esc(b.latest ?? '—')}</span><span class="faint">${esc(b.latestDate ?? '')}${b.target ? ` · target ${esc(b.target)}` : ''}</span></div>
        ${lineChart(b.weights, 'Bodyweight over time')}`,
        `<span class="faint" style="font-size:13px">${esc(b.change ?? '')}</span>`,
      )}
      ${section(
        'Measurements',
        `<div class="rows">
          ${b.height ? `<div class="r"><div class="main">Height</div><span class="val">${esc(b.height)}</span></div>` : ''}
          ${b.age != null ? `<div class="r"><div class="main">Age</div><span class="val">${esc(b.age)}</span></div>` : ''}
          ${b.tape.map((m) => `<div class="r"><div class="main" style="text-transform:capitalize">${esc(m.kind)}<small>${esc(m.date)}</small></div><span class="val">${esc(m.value)}</span></div>`).join('')}</div>`,
      )}
    </div>`;
  return 'Body';
}

// ------------------------------------------------------------------ blood

let openMarker = null;

function blood(host) {
  if (!data) return (host.innerHTML = empty('No backup yet', dataError ?? '')), 'Blood';
  if (!data.labs.length) {
    host.innerHTML = `${subtabs('blood')}${section('No blood results yet', '<p class="muted">Add reports in the app under You → Blood reports. They show here after the next backup.</p>')}`;
    return 'Blood';
  }
  const picked = chat.healthIds;
  host.innerHTML = `${subtabs('blood')}<p class="lede">Each value against the lab's own range. Tick markers to ask about them; only the ticked ones are shared.</p>
    ${section(
      'Blood results',
      `<div class="table-wrap"><table><thead><tr><th></th><th>Marker</th><th class="num">Latest</th><th>Range</th><th></th><th>Date</th></tr></thead><tbody>
      ${data.labs
        .map((x) => {
          const open = openMarker === x.id;
          const row = `<tr class="click${open ? ' open' : ''}" data-marker-row="${esc(x.id)}" aria-expanded="${open}">
            <td style="width:28px"><input type="checkbox" aria-label="Ask about ${esc(x.marker)}" data-pick="${esc(x.id)}" ${picked.has(x.id) ? 'checked' : ''}></td>
            <td>${esc(x.marker)}<div class="faint" style="font-size:12px">${esc(x.category)}</div></td>
            <td class="num">${esc(x.value)}</td>
            <td>${rangeBar(x.num, x.low, x.high)} <span class="faint mono" style="font-size:12px;margin-left:6px">${esc(x.range ?? '')}</span></td>
            <td>${x.flag ? `<span class="tag flag">${esc(x.flag)}</span>` : ''}</td>
            <td class="mut">${esc(x.date)}</td></tr>`;
          const detail = open
            ? `<tr class="detail"><td></td><td colspan="5"><div class="rows">${[...(x.points ?? [])]
                .reverse()
                .map((p) => `<div class="r"><div class="main faint">${esc(p.date)}</div><span class="val">${esc(p.value)}</span></div>`)
                .join('')}</div></td></tr>`
            : '';
          return row + detail;
        })
        .join('')}
      </tbody></table></div>`,
      `<button class="btn sm" id="askPicked" ${picked.size ? '' : 'disabled'}>Ask about ${picked.size ? `${picked.size} ${picked.size === 1 ? 'marker' : 'markers'}` : 'selected'}</button>`,
    )}`;

  host.querySelectorAll('[data-pick]').forEach((c) => {
    c.addEventListener('click', (e) => e.stopPropagation());
    c.addEventListener('change', () => {
      if (c.checked) chat.healthIds.add(c.dataset.pick);
      else chat.healthIds.delete(c.dataset.pick);
      chat.brief = null;
      render();
    });
  });
  host.querySelectorAll('[data-marker-row]').forEach((el) =>
    el.addEventListener('click', () => {
      openMarker = openMarker === el.dataset.markerRow ? null : el.dataset.markerRow;
      render();
    }),
  );
  $('#askPicked')?.addEventListener('click', () => {
    location.hash = '#/ask?ctx=health';
  });
  return 'Blood';
}

// ------------------------------------------------------------------ ask

const CONTEXTS = [
  ['session', 'Last session'],
  ['period', 'Last 8 weeks'],
  ['health', 'Blood results'],
];
const STARTERS = {
  session: ['Review this session.', 'What should I change next time?', 'Was my rest reasonable?'],
  period: ['Review the last 8 weeks.', 'Where am I stalling?', 'Is my split balanced?'],
  health: ['Review these results.', 'Which of these could training affect?', 'What should I ask my doctor?'],
};

const CONTEXT_ICON = { session: 'barbell', period: 'calendar', health: 'droplet' };
const PLACEHOLDER = {
  session: 'Ask about your last session…',
  period: 'Ask about your last 8 weeks…',
  health: 'Ask about the ticked blood markers…',
};

/** Every model of every AI that's ready, as one list for the composer's picker. */
function aiChoices() {
  return (providers ?? [])
    .filter((p) => p.available)
    .flatMap((p) =>
      p.models?.length
        ? p.models.map((m) => ({ value: `${p.id}|${m.id}`, label: `${p.name} · ${m.label}` }))
        : [{ value: `${p.id}|`, label: p.name }],
    );
}

/**
 * Ask, laid out like a chat app: before the first question, a centred
 * prompt with the composer and a few questions to start from; after it, the
 * conversation in one readable column with the composer docked below.
 */
function ask(host, params) {
  if (params.get('ctx') && CONTEXTS.some(([k]) => k === params.get('ctx')) && params.get('ctx') !== store.get('ctx', 'session')) {
    store.set('ctx', params.get('ctx'));
    resetChat();
  }
  const ctx = store.get('ctx', 'session');
  const ctxLabel = CONTEXTS.find(([k]) => k === ctx)[1];
  const current = currentProvider();
  const model = modelOf(current);
  const choices = aiChoices();
  const started = chat.messages.length > 0 || chat.busy;
  const labs = data?.labs ?? [];
  const draft = chat.draft ?? '';
  if (chats === null && !chatsLoading) {
    chatsLoading = true;
    loadChats().then(() => {
      chatsLoading = false;
      if (render.last === 'ask' && !chat.messages.length) render();
    });
  }
  const recent = (chats ?? []).slice(0, 12);

  const aiPill = choices.length
    ? `<label class="pill" title="Which AI answers"><i class="ti ti-sparkles"></i>
        <select id="aiPick" aria-label="Which AI answers">${choices
          .map((c) => `<option value="${esc(c.value)}" ${c.value === `${current?.id}|${model?.id ?? ''}` ? 'selected' : ''}>${esc(c.label)}</option>`)
          .join('')}</select><i class="ti ti-chevron-down"></i></label>`
    : `<a class="pill" href="#/setup"><i class="ti ti-sparkles"></i>${providers ? 'Set up an AI' : 'Checking…'}</a>`;
  const ctxPill = `<label class="pill" title="What the AI reads"><i class="ti ti-${CONTEXT_ICON[ctx]}"></i>
      <select id="ctxPick" aria-label="What to ask about">${CONTEXTS.map(
        ([k, label]) => `<option value="${k}" ${k === ctx ? 'selected' : ''} ${k === 'health' && !labs.length ? 'disabled' : ''}>${label}</option>`,
      ).join('')}</select><i class="ti ti-chevron-down"></i></label>`;

  const composer = `<form class="composer" id="composer">
      <textarea id="question" rows="1" placeholder="${esc(PLACEHOLDER[ctx])}" aria-label="Your question">${esc(draft)}</textarea>
      <div class="cbar">${aiPill}${started ? '' : ctxPill}<span class="grow"></span>
        <button class="send" type="submit" aria-label="Send" title="Send (Enter)" ${chat.busy || !current || !draft.trim() ? 'disabled' : ''}><i class="ti ti-arrow-up"></i></button>
      </div>
    </form>`;
  const brief = chat.brief ? `<pre class="brief">${esc(chat.brief)}</pre>` : '';
  const markers =
    ctx === 'health' && labs.length && !started
      ? `<div class="markerpick"><div class="label">Markers to share</div><div class="mchips">${labs
          .map((x) => {
            const on = chat.healthIds.has(x.id);
            return `<button type="button" class="mchip ${on ? 'on' : ''}" data-marker="${esc(x.id)}" aria-pressed="${on}">${on ? '<i class="ti ti-check"></i>' : ''}${esc(x.marker)}<small>${esc(x.value)}</small></button>`;
          })
          .join('')}</div></div>`
      : '';

  if (!started) {
    host.innerHTML = `<div class="ask empty">
      <div class="askhero">
        <h2>What would you like to know?</h2>
        <p>Answers come from your ${esc(ctxLabel.toLowerCase())}${ctx === 'health' ? '' : ' in this backup'}, read by ${esc(current ? current.name : 'the AI you set up')}.</p>
      </div>
      ${composer}
      <p class="askfoot"><span>${esc(current ? current.privacy : 'Choose an AI in Setup, in the backup menu above.')}</span>
        <button class="textbtn" id="showBrief">${chat.brief ? 'Hide' : 'Show'} what's shared</button>
        <button class="textbtn" id="copyAll" title="The numbers as text, to paste into any AI website">Copy for another AI</button></p>
      ${brief}${markers}
      <div class="tries"><div class="label">Try asking</div>
        <div class="trylist">${STARTERS[ctx].map((s) => `<button class="try" data-starter="${esc(s)}"><span>${esc(s)}</span><i class="ti ti-chevron-right"></i></button>`).join('')}</div>
      </div>
      ${
        recent.length
          ? `<div class="recent"><div class="label">Recent chats</div><div class="rlist">${recent
              .map(
                (c) => `<div class="rchat"><button class="ropen" data-open="${esc(c.id)}"><span class="t">${esc(c.title)}</span>
                  <small>${esc(CONTEXTS.find(([k]) => k === c.context)?.[1] ?? '')} · ${esc(when(c.updatedAt))} · ${c.questions} ${c.questions === 1 ? 'question' : 'questions'}</small></button>
                  <button class="iconbtn sm" data-del="${esc(c.id)}" aria-label="Delete this chat" title="Delete"><i class="ti ti-trash"></i></button></div>`,
              )
              .join('')}</div></div>`
          : ''
      }
    </div>`;
  } else {
    const n = chat.healthIds.size;
    const about = ctx === 'health' ? `${ctxLabel} · ${n} ${n === 1 ? 'marker' : 'markers'}` : ctxLabel;
    host.innerHTML = `<div class="ask">
      <div class="askbar"><span class="about"><i class="ti ti-${CONTEXT_ICON[ctx]}"></i>${esc(about)}</span><span class="grow"></span>
        <button class="btn ghost sm" id="showBrief">${chat.brief ? 'Hide shared' : "What's shared"}</button>
        <button class="btn ghost sm" id="copyAll" title="The numbers and this chat, to paste into any AI website"><i class="ti ti-copy"></i>Copy chat</button>
        <button class="btn ghost sm" id="clearChat" ${chat.busy ? 'disabled' : ''}><i class="ti ti-plus"></i>New chat</button></div>
      ${brief}
      <div class="thread" id="thread">${chat.messages.map(msg).join('')}${
        chat.busy
          ? `<div class="msg ai thinking"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span>${esc(current?.name ?? 'The AI')} is reading your numbers…</span></div>`
          : ''
      }</div>
      <div class="dock">${composer}<p class="askfoot"><span>${esc(current ? current.privacy : '')}</span></p></div>
    </div>`;
  }

  const q = $('#question');
  const sendBtn = $('#composer .send');
  const fit = () => {
    q.style.height = 'auto';
    q.style.height = `${Math.min(q.scrollHeight, 240)}px`;
  };
  fit();
  q.addEventListener('input', () => {
    chat.draft = q.value;
    sendBtn.disabled = chat.busy || !current || !q.value.trim();
    fit();
  });
  q.addEventListener('keydown', (e) => {
    // Enter sends, as in any chat app; Shift+Enter starts a new line.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send(q.value);
    }
  });
  $('#composer').addEventListener('submit', (e) => {
    e.preventDefault();
    send(q.value);
  });
  $('#aiPick')?.addEventListener('change', (e) => {
    const [pid, mid] = e.target.value.split('|');
    store.set('provider', pid);
    if (mid) store.set(`model.${pid}`, mid);
    render();
  });
  $('#ctxPick')?.addEventListener('change', (e) => {
    store.set('ctx', e.target.value);
    resetChat();
    history.replaceState(null, '', '#/ask');
    render();
  });
  host.querySelectorAll('[data-marker]').forEach((b) =>
    b.addEventListener('click', () => {
      if (chat.healthIds.has(b.dataset.marker)) chat.healthIds.delete(b.dataset.marker);
      else chat.healthIds.add(b.dataset.marker);
      chat.brief = null;
      render();
    }),
  );
  $('#showBrief').addEventListener('click', async () => {
    chat.brief = chat.brief ? null : await briefText(ctx);
    render();
  });
  $('#clearChat')?.addEventListener('click', () => {
    resetChat();
    render();
  });
  host.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openChat(b.dataset.open)));
  host.querySelectorAll('[data-del]').forEach((b) =>
    b.addEventListener('click', async () => {
      // Two clicks, so a stray one never deletes a conversation.
      if (b.dataset.armed !== '1') {
        b.dataset.armed = '1';
        b.classList.add('armed');
        b.textContent = 'Delete?';
        return;
      }
      await fetch(`/api/chats/${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' }).catch(() => {});
      chats = (chats ?? []).filter((c) => c.id !== b.dataset.del);
      if (store.get('chatId', null) === b.dataset.del) store.set('chatId', null);
      render();
    }),
  );
  $('#copyAll').addEventListener('click', async () => {
    const text = await briefText(ctx);
    const convo = chat.messages.map((m) => `${m.role === 'user' ? 'Me' : 'AI'}: ${m.content}`).join('\n\n');
    await navigator.clipboard.writeText(`${text}${convo ? `\n\n---\n${convo}` : ''}`);
    toast('Copied. Paste it into any AI chat.');
  });
  host.querySelectorAll('[data-copy]').forEach((b) =>
    b.addEventListener('click', async () => {
      await navigator.clipboard.writeText(chat.messages[Number(b.dataset.copy)]?.content ?? '');
      toast('Answer copied.');
    }),
  );
  host.querySelectorAll('[data-starter]').forEach((b) => b.addEventListener('click', () => send(b.dataset.starter)));

  // After render() has restored the scroll position: show the newest answer
  // from its first line, or the "reading" line while waiting.
  requestAnimationFrame(() => {
    const last = $('#thread')?.lastElementChild;
    if (last) last.scrollIntoView({ block: chat.busy ? 'end' : 'start' });
    q.focus({ preventScroll: true });
  });
  return 'Ask';
}

function msg(m, i) {
  if (m.role === 'user') return `<div class="msg user"><div class="bubble">${esc(m.content)}</div></div>`;
  if (m.error) return `<div class="msg err"><i class="ti ti-alert-circle"></i><span>${esc(m.content)}</span></div>`;
  return `<div class="msg ai"><div class="md">${md(m.content)}</div>
    <div class="meta"><span>${esc(m.by ?? 'AI')}</span><button class="iconbtn sm" data-copy="${i}" aria-label="Copy this answer" title="Copy"><i class="ti ti-copy"></i></button></div></div>`;
}

/**
 * The Markdown an AI usually writes (paragraphs, lists, bold, italics, code,
 * headings, tables) as HTML. Every piece of text is escaped first, so nothing
 * in a reply can add markup of its own.
 */
function md(src) {
  const inline = (s) =>
    s
      .split(/(`[^`]+`)/)
      .map((part, k) =>
        k % 2
          ? `<code>${esc(part.slice(1, -1))}</code>`
          : esc(part)
              .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
              .replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\w)/g, '$1<em>$2</em>'),
      )
      .join('');
  const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  const lines = String(src ?? '').replace(/\r/g, '').split('\n');
  const out = [];
  let para = [];
  let list = null;
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((x) => `<li>${inline(x)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flushPara();
      flushList();
      const code = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    if (!line.trim()) {
      // A blank line ends a paragraph; a list carries on across it.
      flushPara();
      continue;
    }
    const heading = line.match(/^\s*#{1,6}\s+(.*)$/);
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushPara();
      flushList();
      out.push('<hr>');
    } else if (heading) {
      flushPara();
      flushList();
      out.push(`<h3>${inline(heading[1])}</h3>`);
    } else if (line.trim().startsWith('|') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      flushPara();
      flushList();
      const head = cells(line);
      const rows = [];
      i += 1;
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) rows.push(cells(lines[++i]));
      out.push(
        `<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`,
      );
    } else if (bullet || numbered) {
      flushPara();
      const tag = bullet ? 'ul' : 'ol';
      if (list && list.tag !== tag) flushList();
      if (!list) list = { tag, items: [] };
      list.items.push((bullet ?? numbered)[1]);
    } else if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
    } else {
      flushList();
      para.push(line.trim());
    }
  }
  flushPara();
  flushList();
  return out.join('');
}

/** Leave the open conversation; it stays saved and in Recent chats. */
function resetChat() {
  chat.id = null;
  chat.createdAt = 0;
  chat.messages = [];
  chat.brief = null;
  store.set('chatId', null);
}

async function loadChats() {
  try {
    chats = (await (await fetch('/api/chats')).json()).chats ?? [];
  } catch {
    chats = [];
  }
}

/** Saves the open conversation on this PC (companion/chats/), after each question and each answer. */
async function saveChat() {
  if (!chat.id || !chat.messages.length) return;
  try {
    await fetch(`/api/chats/${chat.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ context: store.get('ctx', 'session'), ids: [...chat.healthIds], createdAt: chat.createdAt, messages: chat.messages }),
    });
    chats = null; // Recent chats reloads the next time it shows
  } catch {
    /* the helper stopped: the conversation stays on screen */
  }
}

async function openChat(id, quiet = false) {
  try {
    const res = await fetch(`/api/chats/${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error('missing');
    const c = await res.json();
    Object.assign(chat, { id: c.id, createdAt: c.createdAt, messages: c.messages ?? [], healthIds: new Set(c.ids ?? []), healthOk: false, brief: null, draft: '' });
    store.set('ctx', c.context);
    store.set('chatId', c.id);
  } catch {
    store.set('chatId', null);
    if (!quiet) toast('That chat could not be opened.');
  }
  render();
}

async function briefText(ctx) {
  const ids = ctx === 'health' ? [...chat.healthIds].join(',') : '';
  const res = await fetch(`/api/brief?kind=${ctx}&ids=${encodeURIComponent(ids)}`);
  const body = await res.json();
  return body.text ?? body.error ?? '';
}

async function send(text) {
  const question = String(text ?? '').trim();
  if (!question || chat.busy) return;
  const ctx = store.get('ctx', 'session');
  const p = currentProvider();
  if (!p) return toast('Set up an AI in Setup first.');
  if (ctx === 'health') {
    if (!chat.healthIds.size) return toast('Tick at least one marker first.');
    if (!chat.healthOk) {
      const ok = window.confirm(
        `Send ${chat.healthIds.size} blood ${chat.healthIds.size === 1 ? 'marker' : 'markers'}, with dates, values and ranges, to ${p.name}?\n\n${p.privacy}\n\nThe reply is not medical advice.`,
      );
      if (!ok) return;
      chat.healthOk = true;
    }
  }
  if (!chat.id) {
    chat.id = crypto.randomUUID();
    chat.createdAt = Date.now();
    store.set('chatId', chat.id);
  }
  chat.messages.push({ role: 'user', content: question });
  chat.draft = '';
  chat.busy = true;
  saveChat();
  render();
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: p.id,
        model: modelOf(p)?.id,
        context: ctx,
        ids: [...chat.healthIds],
        messages: chat.messages.filter((m) => !m.error).map(({ role, content }) => ({ role, content })),
      }),
    });
    const body = await res.json();
    if (body.ok) chat.messages.push({ role: 'assistant', content: body.text, by: `${p.name}${body.model ? ` · ${body.model}` : ''} · ${Math.round(body.ms / 1000)} s` });
    else chat.messages.push({ role: 'assistant', content: body.error ?? 'Something went wrong.', error: true });
  } catch {
    chat.messages.push({ role: 'assistant', content: 'The companion helper stopped. Start it again with run.bat.', error: true });
  } finally {
    chat.busy = false;
    saveChat();
    render();
  }
}

// ------------------------------------------------------------------ setup

function setup(host) {
  const list = providers ?? [];
  const current = currentProvider();
  const models = current?.models ?? [];
  const model = modelOf(current);

  host.innerHTML = `<div class="grid2">
    ${section(
      'Which AI',
      `<div class="pick">${list.map((p) => `<button class="choice ${p.id === current?.id ? 'on' : ''}" data-provider="${esc(p.id)}" aria-disabled="${!p.available}" aria-pressed="${p.id === current?.id}">
        <span class="radio"></span><span style="flex:1"><b>${esc(p.name)}</b>${p.available ? '' : ' <span class="tag">not set up</span>'}<small>${esc(p.available ? p.how : (p.detail ?? p.install))}</small></span></button>`).join('') || '<p class="muted">Checking…</p>'}</div>
      ${models.length ? `<div style="margin-top:16px"><div class="label" style="margin-bottom:6px">Model</div><select id="model">${models.map((m) => `<option value="${esc(m.id)}" ${m.id === model?.id ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select>${model?.note ? `<p class="note" style="margin-top:8px">${esc(model.note)}</p>` : ''}</div>` : ''}
      ${current ? `<p class="note">${esc(current.privacy)}</p>` : ''}`,
      '<button class="btn ghost sm" id="refreshAi">Check again</button>',
    )}
    <div class="stack">
      ${phoneCard()}
      ${section('Reading', `<p class="muted">${data ? `<b>${esc(data.file)}</b> in <code>${esc(data.folder)}</code>` : esc(dataError ?? '')}</p>
        <p class="note">Wi-Fi backups and, if <code>backupFolder</code> is set in <code>companion\\config.json</code>, files in that folder too. The newest wins.</p>`)}
      ${section('Privacy', '<p class="muted">This page runs only on this PC. Backups travel encrypted over your Wi-Fi and are saved unencrypted in <code>companion\\received</code>.</p>')}
    </div>
  </div>`;

  host.querySelectorAll('[data-provider]').forEach((b) =>
    b.addEventListener('click', () => {
      const p = list.find((x) => x.id === b.dataset.provider);
      if (!p?.available) return toast(`${p?.name} isn't set up yet.`);
      store.set('provider', p.id);
      render();
    }),
  );
  $('#model')?.addEventListener('change', (e) => {
    store.set(`model.${current.id}`, e.target.value);
    render();
  });
  $('#showPair')?.addEventListener('click', () => {
    showPairing = !showPairing;
    render();
  });
  $('#newKey')?.addEventListener('click', async () => {
    const b = $('#newKey');
    if (b.dataset.armed !== '1') {
      b.dataset.armed = '1';
      b.textContent = 'Click again to confirm';
      return;
    }
    sync = await (await fetch('/api/sync/new-key', { method: 'POST' })).json();
    showPairing = true;
    render();
    toast('New key made. Scan the code on your phone.');
  });
  $('#refreshAi').addEventListener('click', async () => {
    await loadProviders();
    render();
  });
  return 'Setup';
}

/** Wi-Fi sync: the last backup received, and the pairing QR when asked for (or before the first). */
function phoneCard() {
  if (!sync) return section('Phone', '<p class="muted">Checking…</p>');
  const last = sync.lastReceived;
  const open = showPairing || !last;
  const status = last
    ? `<p><span class="dot"></span> Last backup <b>${esc(when(last.at))}</b>${last.sessions != null ? ` · ${last.sessions} workouts` : ''}</p>`
    : '<p class="muted">Not paired yet. Your phone sends its backup here over Wi-Fi after every workout.</p>';
  const moved = sync.addressChanged
    ? '<p class="warn" style="margin-top:10px">This PC\'s address changed since the phone last reached it. Scan the code again on the phone.</p>'
    : '';
  const pair = !open
    ? ''
    : sync.qr
      ? `<div class="pairing">
          <div class="qr">${sync.qr}</div>
          <ol class="steps">
            <li>Open the <b>camera</b> on your phone and point it at this code. Tap the link to open Forte, then <b>Pair</b>.</li>
            <li>No link? In Forte: You → PC companion → <b>Pair with PC</b>, and paste the link below.</li>
            <li>When Windows asks, allow Node.js on <b>private networks</b> only.</li>
          </ol>
        </div>
        <details style="margin-top:10px"><summary class="faint">Pairing link and addresses</summary>
          <p class="note">${sync.hosts.map((h) => `<code>${esc(h)}:${sync.port}</code>`).join(' ')}</p>
          <textarea class="linkbox" readonly rows="3">${esc(sync.link)}</textarea></details>
        <p class="note">The code holds the key to your backups. Show it only to your own phone.</p>`
      : '<p class="warn" style="margin-top:10px">No home-network address found. Connect this PC to your Wi-Fi or router.</p>';
  return section(
    'Phone',
    `${status}${moved}${pair}
    ${open && last ? '<button class="btn ghost sm" id="newKey" style="margin-top:12px">Make a new key</button><p class="note">A new key stops the paired phone until it scans again. Use it if the code was seen by someone else.</p>' : ''}`,
    last ? `<button class="btn ghost sm" id="showPair">${open ? 'Hide code' : 'Pair again'}</button>` : '',
  );
}

// ------------------------------------------------------------------ router

const ROUTES = { overview, lifts, sessions, muscles, body, blood, ask, setup };

function render() {
  const [rawPath, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const pathPart = OLD[rawPath] ?? rawPath;
  const name = ROUTES[pathPart] ? pathPart : 'overview';
  $('#tabs').innerHTML = NAV.map(
    ([id, label]) => `<a class="${id === name ? 'on' : ''}" href="#/${id}" ${id === name ? 'aria-current="page"' : ''}>${label}</a>`,
  ).join('');
  $('#bottomtabs').innerHTML = PHONE_TABS.map(([label, icon, first, inside]) => {
    const on = inside.includes(name);
    return `<a class="${on ? 'on' : ''}" href="#/${first}" ${on ? 'aria-current="page"' : ''}><i class="ti ti-${icon}"></i><span>${label}</span></a>`;
  }).join('');
  const scroll = window.scrollY;
  document.body.dataset.view = name;
  const title = ROUTES[name]($('#view'), new URLSearchParams(query));
  $('#crumb').textContent = title;
  document.title = `${title} · Forte Companion`;
  // Re-rendering the same section (a tab, a selection) keeps your place; a new section starts at the top.
  window.scrollTo(0, render.last === name ? scroll : 0);
  render.last = name;
  document.querySelectorAll('[data-lift]').forEach((el) =>
    el.addEventListener('click', () => {
      location.hash = `#/lifts?id=${encodeURIComponent(el.dataset.lift)}`;
    }),
  );
}

// ------------------------------------------------------------------ chrome

/** Light by default; follows the PC's setting until switched here. */
function effectiveTheme() {
  const saved = store.get('theme', null);
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme() {
  const saved = store.get('theme', null);
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
  else delete document.documentElement.dataset.theme;
  $('#themeBtn i').className = `ti ti-${effectiveTheme() === 'dark' ? 'sun' : 'moon'}`;
}

applyTheme();
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
$('#themeBtn').addEventListener('click', () => {
  store.set('theme', effectiveTheme() === 'dark' ? 'light' : 'dark');
  applyTheme();
});

const menu = $('#syncMenu');
const closeMenu = () => {
  menu.classList.add('hide');
  $('#syncBtn').setAttribute('aria-expanded', 'false');
};
$('#syncBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const opening = menu.classList.contains('hide');
  menu.classList.toggle('hide', !opening);
  $('#syncBtn').setAttribute('aria-expanded', String(opening));
});
document.addEventListener('click', (e) => {
  if (!menu.contains(e.target)) closeMenu();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeMenu();
});
menu.querySelector('a').addEventListener('click', closeMenu);
$('#reload').addEventListener('click', async () => {
  closeMenu();
  await loadData();
  render();
  toast(data ? 'Newest backup loaded.' : 'No backup found.');
});
window.addEventListener('hashchange', render);
// Draw as soon as the numbers are in; checking which AI tools are installed
// takes a moment, so it fills in afterwards.
await Promise.all([loadData(), loadSync()]);
render();
loadProviders().then(render);
if (store.get('chatId', null)) openChat(store.get('chatId', null), true);

// A new backup from the phone shows up on its own: a cheap local check every
// 10 seconds while this tab is visible.
setInterval(async () => {
  if (document.hidden) return;
  const before = sync?.lastReceived?.at ?? null;
  const changedHosts = JSON.stringify(sync?.hosts ?? []);
  await loadSync();
  const after = sync?.lastReceived?.at ?? null;
  if (after !== before) {
    await loadData();
    render();
    toast('New backup from your phone.');
  } else if (render.last === 'setup' && JSON.stringify(sync?.hosts ?? []) !== changedHosts) {
    render();
  }
}, 10_000);
