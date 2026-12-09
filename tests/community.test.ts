import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import { openDb } from '../server/db';
import type { CommunityItem } from '../shared/types';

const KEY = 'test-key';
let app: ReturnType<typeof createApp>;

const json = (method: string, body: unknown, headers: Record<string, string> = {}) => ({
  method, body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers },
});
/** Sends a suggestion as an attendee would. It waits for the facilitator. */
const submit = (voter: string, purpose: string, prompt?: string) =>
  app.request('/api/community', json('POST', { voter, purpose, prompt }));
const approve = (id: number, key = KEY) =>
  app.request(`/api/community/${id}/approve`, { method: 'POST', headers: { 'x-facilitator-key': key } });
const waiting = async () =>
  (await (await app.request('/api/community/waiting', { headers: { 'x-facilitator-key': KEY } })).json()) as CommunityItem[];
/** A suggestion the facilitator has approved, which is what most tests are about. */
const share = async (voter: string, purpose: string, prompt?: string) => {
  const res = await submit(voter, purpose, prompt);
  if (res.status === 201) await approve(((await res.clone().json()) as { id: number }).id);
  return res;
};
const react = (id: number, voter: string, kind: string | null) =>
  app.request(`/api/community/${id}/reactions`, json('PUT', { voter, kind }));
const list = async () => (await (await app.request('/api/community')).json()) as CommunityItem[];

beforeAll(async () => { app = createApp(await openDb(), KEY); });

describe('community prompts', () => {
  it('shows nothing until the facilitator approves it', async () => {
    const res = await submit('voter-wait', 'Summarising a long report');
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: number };
    expect(await list()).toEqual([]);
    expect((await react(id, 'voter-zzzz', 'happy')).status).toBe(404); // nothing to vote on yet
    expect((await app.request('/api/community/waiting')).status).toBe(401);
    expect((await waiting()).map((i) => i.purpose)).toEqual(['Summarising a long report']);
    expect((await approve(id, 'wrong')).status).toBe(401);
    expect((await approve(id)).status).toBe(204);
    expect((await list()).map((i) => i.purpose)).toEqual(['Summarising a long report']);
    expect(await waiting()).toEqual([]);
    // Removing works on a waiting entry too, and tidies up after this test.
    const other = (await (await submit('voter-wait', 'Something to turn down')).json()) as { id: number };
    for (const n of [other.id, id]) {
      expect((await app.request(`/api/community/${n}`, { method: 'DELETE', headers: { 'x-facilitator-key': KEY } })).status).toBe(204);
    }
    expect(await waiting()).toEqual([]);
    expect(await list()).toEqual([]);
  });

  it('gives the date shared to the facilitator only', async () => {
    const { id } = (await (await submit('voter-date', 'Checking a date')).json()) as { id: number };
    const stamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
    expect((await waiting())[0].createdAt).toMatch(stamp);
    await approve(id);
    expect((await list())[0]).not.toHaveProperty('createdAt');
    const wrong = (await (await app.request('/api/community', { headers: { 'x-facilitator-key': 'wrong' } })).json()) as CommunityItem[];
    expect(wrong[0]).not.toHaveProperty('createdAt');
    const mine = (await (await app.request('/api/community', { headers: { 'x-facilitator-key': KEY } })).json()) as CommunityItem[];
    expect(mine[0].createdAt).toMatch(stamp);
    expect(Math.abs(Date.now() - Date.parse(mine[0].createdAt!))).toBeLessThan(60000);
    await app.request(`/api/community/${id}`, { method: 'DELETE', headers: { 'x-facilitator-key': KEY } });
    expect(await list()).toEqual([]);
  });

  it('lists an approved prompt, and the prompt text is optional', async () => {
    expect((await share('voter-aaaa', '  Tidying   meeting notes ', 'Turn these notes into actions: [notes]')).status).toBe(201);
    expect((await share('voter-bbbb', 'Planning my week')).status).toBe(201);
    const items = await list();
    expect(items.map((i) => [i.purpose, i.prompt])).toEqual([
      ['Planning my week', ''], ['Tidying meeting notes', 'Turn these notes into actions: [notes]']]);
  });

  it('treats the same suggestion sent twice as one entry', async () => {
    const before = (await list()).length;
    const again = await share('voter-bbbb', 'Planning my week');
    expect(again.status).toBe(200);
    expect((await list()).length).toBe(before);
  });

  it('needs a purpose and refuses text that is too long', async () => {
    expect((await share('voter-aaaa', 'x')).status).toBe(400);
    expect((await share('voter-aaaa', 'y'.repeat(121))).status).toBe(400);
    expect((await share('voter-aaaa', 'Fine purpose', 'z'.repeat(1501))).status).toBe(400);
  });

  it('refuses email addresses and phone numbers, since everyone can see it', async () => {
    const email = await share('voter-aaaa', 'Emailing sam@example.com about leave');
    expect(email.status).toBe(400);
    expect((await email.json()).error).toMatch(/email address/);
    expect((await share('voter-aaaa', 'Chasing a supplier', 'Call 029 2018 0123 and ask')).status).toBe(400);
    expect((await share('voter-aaaa', 'Budgeting', 'Split £1,200 across 12 months')).status).toBe(201);
  });

  it('ranks by votes, one changeable face per person', async () => {
    const week = (await list()).find((i) => i.purpose === 'Planning my week')!;
    const notes = (await list()).find((i) => i.purpose === 'Tidying meeting notes')!;
    await react(notes.id, 'voter-cccc', 'neutral');
    await react(notes.id, 'voter-cccc', 'happy');
    await react(notes.id, 'voter-dddd', 'happy');
    await react(week.id, 'voter-cccc', 'sad');
    const items = await list();
    expect(items[0]).toMatchObject({ purpose: 'Tidying meeting notes', points: 6, happy: 2, neutral: 0 });
    expect(items.find((i) => i.id === week.id)).toMatchObject({ points: -3, sad: 1 });
    await react(notes.id, 'voter-dddd', null);
    expect((await list())[0]).toMatchObject({ points: 3, happy: 1 });
  });

  it('lets only the facilitator hide a prompt, and a hidden one cannot be voted on', async () => {
    const week = (await list()).find((i) => i.purpose === 'Planning my week')!;
    expect((await app.request(`/api/community/${week.id}`, { method: 'DELETE' })).status).toBe(401);
    expect((await app.request(`/api/community/${week.id}`, { method: 'DELETE', headers: { 'x-facilitator-key': KEY } })).status).toBe(204);
    expect((await list()).some((i) => i.id === week.id)).toBe(false);
    expect((await react(week.id, 'voter-eeee', 'happy')).status).toBe(404);
  });

  it('stops one person flooding the list', async () => {
    for (let i = 0; i < 5; i++) expect((await share('voter-flood', `Idea number ${'abcde'[i]}`)).status).toBe(201);
    expect((await share('voter-flood', 'One too many')).status).toBe(429);
    expect((await share('voter-other', 'Someone else is fine')).status).toBe(201);
  });
  it('does not let people vote on their own entry, and tells them which entries are theirs', async () => {
    const mine = await (await share('voter-ffff', 'Drafting a risk register')).json() as { id: number };
    const own = await react(mine.id, 'voter-ffff', 'happy');
    expect(own.status).toBe(403);
    expect((await own.json()).error).toMatch(/your own/);
    expect((await react(mine.id, 'voter-gggg', 'happy')).status).toBe(204);
    const asMe = (await (await app.request('/api/community', { headers: { 'x-voter': 'voter-ffff' } })).json()) as CommunityItem[];
    expect(asMe.find((i) => i.id === mine.id)).toMatchObject({ mine: true, happy: 1 });
    expect(asMe.filter((i) => i.mine).length).toBe(1);
    const asOther = (await (await app.request('/api/community', { headers: { 'x-voter': 'voter-gggg' } })).json()) as CommunityItem[];
    expect(asOther.some((i) => i.mine)).toBe(false);
    expect((await list()).some((i) => i.mine)).toBe(false); // nobody named: nothing marked
  });
});
