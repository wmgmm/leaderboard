import { API } from '../../shared/client';
import type { CommunityItem } from '../../shared/types';
import { copyText, el } from './api';
import { FACES } from './faces';

// The facilitator's page: approve or turn down a community prompt, take one down, undo a
// flood, clear votes.
// Everything here needs the passphrase, which the server checks on every request.
// It is kept for this browser tab only (sessionStorage), never saved to the device.

const main = document.getElementById('main')!;
const KEY = 'totp-facilitator';
let passphrase = '';
try { passphrase = sessionStorage.getItem(KEY) || ''; } catch { /* storage blocked: ask each time */ }

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10000);
  const res = await fetch(API + path, {
    signal: abort.signal,
    method,
    headers: { 'x-facilitator-key': passphrase, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    // No answer is not a refusal: a clear or a remove may have gone through all the same.
    throw new Error(method === 'GET' ? 'The vote server did not answer. Try again in a moment.' : 'No answer from the vote server. It may still have gone through: check before trying again.');
  }).finally(() => clearTimeout(timer));
  if (res.status === 401) throw new Error('That passphrase was not accepted.');
  if (!res.ok) {
    const problem = await res.json().catch(() => null);
    throw new Error((problem && problem.error) || 'The vote server did not answer. Try again in a moment.');
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: '2-digit', month: '2-digit', year: 'numeric' });
/** The UK day it was shared, as 08/12/2026, or '' if the server sent no date. */
function dayOf(item: CommunityItem): string {
  const at = Date.parse(item.createdAt || '');
  return Number.isNaN(at) ? '' : DAY.format(at);
}

/** An entry on this page: `waiting` until it has been approved. */
type Entry = CommunityItem & { waiting?: boolean };

/**
 * One card per day, newest day first, so it is plain which session an entry came from.
 * In a day the waiting ones sit on top, then the approved, each oldest first. Every entry is
 * shown as it was sent in. Each card has a button that copies its uses and prompts as text.
 */
function byDay(items: Entry[], row: (item: Entry) => HTMLElement): HTMLElement[] {
  const days = new Map<string, Entry[]>();
  const at = (i: Entry) => Date.parse(i.createdAt || '') || 0;
  for (const item of [...items].sort((a, b) => (at(b) - at(a)) || b.id - a.id)) {
    const day = dayOf(item);
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  const out: HTMLElement[] = [];
  days.forEach((list, day) => {
    list.sort((a, b) => (Number(!!b.waiting) - Number(!!a.waiting)) || a.id - b.id);
    const waiting = list.filter((i) => i.waiting).length;
    const copy = el('button', { type: 'button', class: 'btn-copy' }, 'Copy this day');
    copy.addEventListener('click', async () => {
      const text = [day || 'Date not known', ...list.map((i) => `Use: ${i.purpose}${i.prompt ? `\nPrompt: ${i.prompt}` : ''}`)].join('\n\n') + '\n';
      copy.textContent = (await copyText(text)) ? `Copied ${list.length}` : 'Could not copy';
      setTimeout(() => { copy.textContent = 'Copy this day'; }, 1800);
    });
    out.push(el('div', { class: 'facilitator-daycard' },
      el('div', { class: 'facilitator-day' },
        el('h3', {}, day || 'Date not known'),
        el('span', { class: 'muted' }, `${waiting} waiting, ${list.length - waiting} showing`),
        copy),
      ...list.map(row)));
  });
  return out;
}

/**
 * A button that asks once more before doing something that cannot be undone:
 * the first press changes its wording, the second within a few seconds does it.
 */
function careful(label: string, sure: string | (() => string), act: () => Promise<string>, report: (text: string) => void) {
  const button = el('button', { type: 'button', class: 'btn-copy danger' }, label);
  let armed = 0;
  let armedAt = 0;
  button.addEventListener('click', async () => {
    if (!armed) {
      button.textContent = typeof sure === 'string' ? sure : sure();
      armedAt = Date.now();
      armed = window.setTimeout(() => { armed = 0; button.textContent = label; }, 5000);
      return;
    }
    if (Date.now() - armedAt < 700) return; // a double click is one press, not a yes
    clearTimeout(armed);
    armed = 0;
    button.textContent = label;
    button.disabled = true;
    try { report(await act()); } catch (err) { report((err as Error).message); }
    button.disabled = false;
  });
  return button;
}

function showSignIn(message = '') {
  const input = el('input', { type: 'password', id: 'passphrase', autocomplete: 'off', class: 'wide-input' });
  const form = el('form', { class: 'section-card share-form-plain' },
    el('div', { class: 'eyebrow' }, 'Facilitators only'),
    el('h2', {}, 'Passphrase'),
    el('label', { for: 'passphrase' }, 'The facilitator passphrase set on the vote server'),
    input,
    el('div', { class: 'action-bar' }, el('button', { class: 'btn-copy big', type: 'submit' }, 'Open')),
    el('p', { class: 'error', role: 'alert' }, message));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    passphrase = input.value;
    try {
      await call('/api/facilitator/check');
      try { sessionStorage.setItem(KEY, passphrase); } catch { /* fine */ }
      showTools();
    } catch (err) {
      passphrase = '';
      showSignIn((err as Error).message);
    }
  });
  main.replaceChildren(form);
  input.focus();
}

function showTools() {
  const said = el('p', { class: 'vote-status', role: 'status' });
  // What just happened, brought into view: the buttons can be a long way down the page.
  const say = (text: string) => { said.textContent = text; said.scrollIntoView({ block: 'center' }); };
  const report = (text: string) => { say(text); refresh(); };
  const list = el('div', {});
  const minutesBox = (id: string) => el('input', { type: 'number', id, min: '1', max: '1440', value: '15', class: 'minutes' });
  const minutesOf = (box: HTMLInputElement) => Math.min(1440, Math.max(1, Math.round(Number(box.value) || 15)));

  const floodMinutes = minutesBox('flood-minutes');
  const voteMinutes = minutesBox('vote-minutes');

  const remove = (item: CommunityItem) => careful('Remove', 'Sure? Remove', async () => {
    await call(`/api/community/${item.id}`, 'DELETE');
    return `Removed: "${item.purpose}". Its words are wiped from the database.`;
  }, report);

  // Nothing an attendee shares is shown to anyone until it is approved here.
  const row = (item: Entry) => {
    if (!item.waiting) {
      return el('div', { class: 'facilitator-row' },
        el('div', { class: 'facilitator-text' },
          el('strong', {}, item.purpose),
          item.prompt ? el('p', { class: 'muted' }, item.prompt) : '',
          el('p', { class: 'tally' }, FACES.map((f) => `${f.emoji} ${item[f.kind]}`).join('  '))),
        remove(item));
    }
    const approve = el('button', { type: 'button', class: 'btn-copy' }, 'Approve');
    approve.addEventListener('click', async () => {
      approve.disabled = true;
      try {
        await call(`/api/community/${item.id}/approve`, 'POST');
        report(`Approved: "${item.purpose}". It is now on the pages.`);
      } catch (err) { approve.disabled = false; report((err as Error).message); }
    });
    return el('div', { class: 'facilitator-row' },
      el('div', { class: 'facilitator-text' },
        el('span', { class: 'waiting-tag' }, 'Waiting'),
        el('strong', {}, item.purpose),
        item.prompt ? el('p', { class: 'muted' }, item.prompt) : ''),
      approve, remove(item));
  };

  // The whole database as one file, saved by the browser. Nothing in it is personal.
  const backup = el('button', { type: 'button', class: 'btn-copy' }, 'Download backup');
  backup.addEventListener('click', async () => {
    backup.disabled = true;
    try {
      const all = await call<{ exported_at: string; reactions: unknown[]; reactions_archive: unknown[] }>('/api/facilitator/export');
      const link = el('a', {
        href: URL.createObjectURL(new Blob([JSON.stringify(all, null, 1)], { type: 'application/json' })),
        download: `leaderboard-backup-${all.exported_at.slice(0, 16).replace(/[:T]/g, '-')}.json`,
      });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      say(`Backup downloaded: ${all.reactions.length} votes on the chart, ${all.reactions_archive.length} cleared.`);
    } catch (err) { say((err as Error).message); }
    backup.disabled = false;
  });

  async function refresh() {
    let waiting: CommunityItem[];
    let showing: CommunityItem[];
    try {
      // Both with the passphrase, so the dates come too.
      [waiting, showing] = await Promise.all([call<CommunityItem[]>('/api/community/waiting'), call<CommunityItem[]>('/api/community')]);
    } catch {
      // Keep what is showing; say so only if there is nothing yet.
      if (!list.childElementCount) list.replaceChildren(el('p', { class: 'muted' }, 'The vote server did not answer. Trying again shortly.'));
      return;
    }
    const items: Entry[] = [...waiting.map((i) => ({ ...i, waiting: true })), ...showing];
    if (!items.length) {
      list.replaceChildren(el('p', { class: 'muted' }, 'No community prompts yet.'));
      return;
    }
    list.replaceChildren(...byDay(items, row));
  }

  main.replaceChildren(
    el('section', { class: 'section-card' },
      el('div', { class: 'eyebrow' }, 'Community prompts'),
      el('h2', {}, 'Approve or take down, by day'),
      el('p', { class: 'muted' }, 'Every entry as it was sent in, newest day first. Waiting ones are at the top of their day: nobody else sees them until you approve. Removing is for good: the entry leaves every page and its words are wiped. Page viewers see it go within 20 seconds.'),
      said,
      list,
      el('div', { class: 'facilitator-bulk' },
        el('label', { for: 'flood-minutes' }, 'A flood? Remove everything added in the last'), floodMinutes, el('span', {}, 'minutes'),
        careful('Remove them all', () => `Sure? Remove all from the last ${minutesOf(floodMinutes)} minutes, approved or not`, async () => {
          const out = await call<{ removed: number }>('/api/community/remove-recent', 'POST', { minutes: minutesOf(floodMinutes) });
          return `Removed ${out.removed} ${out.removed === 1 ? 'entry' : 'entries'}.`;
        }, report))),
    el('section', { class: 'section-card' },
      el('div', { class: 'eyebrow' }, 'The chart'),
      el('h2', {}, 'Clear votes'),
      el('p', { class: 'muted' }, 'For undoing a burst of fake votes. Cleared votes leave the chart for good, but they are kept in an archive and are in the backup below. There is no need to clear the chart between workshops.'),
      el('div', { class: 'facilitator-bulk' },
        el('label', { for: 'vote-minutes' }, 'Clear votes cast in the last'), voteMinutes, el('span', {}, 'minutes'),
        careful('Clear those votes', () => `Sure? Clear the last ${minutesOf(voteMinutes)} minutes of votes`, async () => {
          const out = await call<{ cleared: number }>('/api/sessions/OPEN/clear-votes', 'POST', { minutes: minutesOf(voteMinutes) });
          return `Cleared ${out.cleared} ${out.cleared === 1 ? 'vote' : 'votes'}.`;
        }, report)),
      el('div', { class: 'facilitator-bulk' },
        el('span', {}, 'Or wipe the chart completely:'),
        careful('Clear every vote', 'Sure? Every vote goes', async () => {
          const out = await call<{ cleared: number }>('/api/sessions/OPEN/clear-votes', 'POST', {});
          return `Cleared all ${out.cleared} votes. The chart is empty; the votes are kept in the archive.`;
        }, report))),
    el('section', { class: 'section-card' },
      el('div', { class: 'eyebrow' }, 'Safe keeping'),
      el('h2', {}, 'Download a backup'),
      el('p', { class: 'muted' }, 'Every vote (including cleared ones) and every community prompt, as one file. Take one after each workshop.'),
      el('div', { class: 'action-bar' }, backup)),
    el('p', { class: 'muted', style: 'text-align:center' },
      el('button', { type: 'button', class: 'linkish', id: 'sign-out' }, 'Lock this page')));
  document.getElementById('sign-out')!.addEventListener('click', () => {
    passphrase = '';
    try { sessionStorage.removeItem(KEY); } catch { /* fine */ }
    showSignIn();
  });
  refresh();
  setInterval(() => { if (!document.hidden && !main.contains(document.activeElement)) refresh(); }, 15000);
}

// A passphrase kept from earlier in this tab is checked again before anything is shown.
if (passphrase) call('/api/facilitator/check').then(showTools, () => { passphrase = ''; showSignIn(); });
else showSignIn();
