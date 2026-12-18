import { test, expect } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';
import { WORKER_URL, TEST_DOMAIN, createTestAddress, deleteAddress } from '../../fixtures/test-helpers';

const ADMIN_HEADERS = { 'x-admin-auth': 'e2e-admin-pass' };
const GROUPS_URL = `${WORKER_URL}/admin/address_groups`;
const TARGET = 'forward-target@outside.example';

const post = (request: APIRequestContext, path: string, data: object) =>
  request.post(`${GROUPS_URL}${path}`, { headers: ADMIN_HEADERS, data });

async function postOk(request: APIRequestContext, path: string, data: object) {
  const res = await post(request, path, data);
  expect(res.ok(), await res.text()).toBe(true);
}

async function getGroup(request: APIRequestContext, name: string) {
  const body = await (await request.get(GROUPS_URL, { headers: ADMIN_HEADERS })).json();
  return body.groups.find((group: { name: string }) => group.name === name);
}

async function saveForwardingRules(request: APIRequestContext, emailForwardingList: object[]) {
  const res = await request.post(`${WORKER_URL}/admin/account_settings`, {
    headers: ADMIN_HEADERS,
    data: {
      blockList: [],
      sendBlockList: [],
      verifiedAddressList: [],
      fromBlockList: [],
      noLimitSendAddressList: [],
      emailRuleSettings: emailForwardingList.length ? { emailForwardingList } : {},
      addressCreationSettings: {},
    },
  });
  expect(res.ok()).toBe(true);
}

async function receive(request: APIRequestContext, to: string) {
  const id = `address-group-${Date.now()}-${Math.random()}`;
  const raw = [
    'From: sender@test.example.com',
    `To: ${to}`,
    `Subject: ${id}`,
    `Message-ID: <${id}@test>`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Address group test',
  ].join('\r\n');
  const res = await request.post(`${WORKER_URL}/__test/receive_mail`, {
    data: { from: 'sender@test.example.com', to, raw },
  });
  expect(res.ok()).toBe(true);
  const body = await res.json();
  expect(body.success).toBe(true);
  return body.forwardedTo ?? [];
}

test.describe('Address groups', () => {
  const names = ['e2e-quiet', 'e2e-renamed', 'e2e-loud'];

  test.beforeEach(async ({ request }) => {
    await saveForwardingRules(request, [{ domains: [], forward: TARGET, deleteOriginal: true }]);
  });
  test.afterEach(async ({ request }) => {
    for (const name of names) await postOk(request, '/delete', { name });
    await saveForwardingRules(request, []);
  });

  test('members follow the forwarding setting of their group, including later ones', async ({ request }) => {
    const first = await createTestAddress(request, 'group-first');
    const later = await createTestAddress(request, 'group-later');
    const outside = await createTestAddress(request, 'group-outside');
    try {
      await postOk(request, '', { name: 'e2e-quiet', forward: false, addresses: [first.address] });

      // The recipient's domain may arrive in any case
      const upperCased = first.address.replace(`@${TEST_DOMAIN}`, `@${TEST_DOMAIN.toUpperCase()}`);
      expect(await receive(request, upperCased)).toEqual([]);
      expect(await receive(request, outside.address)).toEqual([TARGET]);

      // Not forwarded, so a rule with deleteOriginal must not delete the only copy
      const mails = await (await request.get(`${WORKER_URL}/api/mails?limit=10&offset=0`, {
        headers: { Authorization: `Bearer ${first.jwt}` },
      })).json();
      expect(mails.results).toHaveLength(1);

      expect(await receive(request, later.address)).toEqual([TARGET]);
      await postOk(request, '/move', { address: later.address, group: 'e2e-quiet' });
      expect(await receive(request, later.address)).toEqual([]);

      const addresses = [first.address, later.address];
      await postOk(request, '', { name: 'e2e-quiet', previous_name: 'e2e-quiet', forward: true, addresses });
      expect(await receive(request, first.address)).toEqual([TARGET]);
      await postOk(request, '', { name: 'e2e-quiet', previous_name: 'e2e-quiet', forward: false, addresses });

      await postOk(request, '/move', { address: later.address, group: null });
      expect(await receive(request, later.address)).toEqual([TARGET]);

      await postOk(request, '/delete', { name: 'e2e-quiet' });
      expect(await getGroup(request, 'e2e-quiet')).toBeUndefined();
      expect(await receive(request, first.address)).toEqual([TARGET]);
    } finally {
      for (const { jwt } of [first, later, outside]) await deleteAddress(request, jwt);
    }
  });

  test('renames, replaces members, and keeps each address in one group', async ({ request }) => {
    const a = await createTestAddress(request, 'group-a');
    const b = await createTestAddress(request, 'group-b');
    const [addressA, addressB] = [a.address.toLowerCase(), b.address.toLowerCase()];
    try {
      await postOk(request, '', { name: 'e2e-quiet', forward: false, addresses: [a.address] });
      await postOk(request, '', { name: 'e2e-renamed', previous_name: 'e2e-quiet', forward: false, addresses: [b.address] });
      expect(await getGroup(request, 'e2e-quiet')).toBeUndefined();
      expect(await getGroup(request, 'e2e-renamed')).toEqual({ name: 'e2e-renamed', forward: false, addresses: [addressB] });
      expect(await receive(request, b.address)).toEqual([]);

      await postOk(request, '', { name: 'e2e-loud', forward: true, addresses: [a.address, b.address] });
      expect((await getGroup(request, 'e2e-loud')).addresses.sort()).toEqual([addressA, addressB].sort());
      expect((await getGroup(request, 'e2e-renamed')).addresses).toEqual([]);
      expect(await receive(request, b.address)).toEqual([TARGET]);
    } finally {
      for (const { jwt } of [a, b]) await deleteAddress(request, jwt);
    }
  });

  test('a deleted address stays quiet after its group is renamed', async ({ request }) => {
    const gone = await createTestAddress(request, 'group-gone');
    await postOk(request, '', { name: 'e2e-quiet', forward: false, addresses: [gone.address] });
    await deleteAddress(request, gone.jwt);
    expect((await getGroup(request, 'e2e-quiet')).addresses).toEqual([]);
    await postOk(request, '', { name: 'e2e-renamed', previous_name: 'e2e-quiet', forward: false, addresses: [] });
    expect(await receive(request, gone.address)).toEqual([]);
  });

  test('rejects invalid input', async ({ request }) => {
    await postOk(request, '', { name: 'e2e-quiet', forward: false, addresses: [] });
    const cases: [string, object, number][] = [
      ['', { name: ' ', forward: false, addresses: [] }, 400],
      ['', { name: 'e2e-loud', addresses: [] }, 400],
      ['', { name: 'e2e-loud', forward: false, addresses: ['no-at-sign'] }, 400],
      ['', { name: 'e2e-quiet', forward: false, addresses: [] }, 409],
      ['', { name: 'e2e-loud', previous_name: 'e2e-missing', forward: false, addresses: [] }, 404],
      ['/move', { address: 'a@test.example.com', group: 'e2e-missing' }, 404],
    ];
    for (const [path, data, status] of cases) expect((await post(request, path, data)).status()).toBe(status);
  });
});
