import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import postgres from 'postgres';
// Opt-in destructive fixture check. Both endpoints must stay on loopback.
const { WORKER_TEST_URL, WORKER_TEST_DATABASE_URL, WORKER_TEST_AUTH_SECRET, WORKER_TEST_CRON_SECRET } = process.env;
if (!WORKER_TEST_URL || !WORKER_TEST_DATABASE_URL || !WORKER_TEST_AUTH_SECRET || !WORKER_TEST_CRON_SECRET) {
  throw new Error('Set WORKER_TEST_URL, WORKER_TEST_DATABASE_URL, WORKER_TEST_AUTH_SECRET and WORKER_TEST_CRON_SECRET');
}
const endpoint = new URL(WORKER_TEST_URL);
const database = new URL(WORKER_TEST_DATABASE_URL);
const loopback = host => ['localhost', '127.0.0.1', '[::1]'].includes(host);
if (!loopback(endpoint.hostname) || !loopback(database.hostname) || database.pathname !== '/worker_tests') {
  throw new Error('Worker QA requires a loopback Worker and the disposable worker_tests database');
}
const base = endpoint.origin;
const sql = postgres(WORKER_TEST_DATABASE_URL, { max: 1, ssl: false, onnotice() { } });
const read = async (path, options = {}) => {
  const response = await fetch(base + path, { redirect: 'manual', ...options });
  return { status: response.status, text: await response.text(), headers: response.headers };
};
// The page cache (lib/page-cache.ts): a hit must carry a nonce of its own, in
// the CSP header and every nonce attribute, and none of the stored one.
const cspNonce = r => /'nonce-([^']+)'/.exec(r.headers.get('content-security-policy') ?? '')?.[1];
const assertFreshHit = (first, second, label) => {
  assert.equal(second.headers.get('x-page-cache'), 'hit', `${label}: second request is a cache hit`);
  const old = cspNonce(first);
  const nonce = cspNonce(second);
  assert.ok(old && nonce, `${label}: both carry a CSP nonce`);
  assert.notEqual(nonce, old, `${label}: the hit has a new nonce`);
  for (const [, value] of second.text.matchAll(/nonce="([^"]*)"/g)) assert.equal(value, nonce, `${label}: body nonce equals the CSP nonce`);
  assert.ok(second.text.includes(nonce), `${label}: the body carries the new nonce`);
  assert.ok(!second.text.includes(old), `${label}: the old nonce is gone from the body`);
  for (const [name, value] of second.headers) assert.ok(!value.includes(old), `${label}: the old nonce is gone from ${name}`);
};
// What Next's router sends when /tv calls router.refresh(), with its _rsc hash (Next's computeCacheBustingSearchParam).
// Captured from Chromium on /tv?refresh=15 (Next 16.4.6).
const tvTree = encodeURIComponent(JSON.stringify(['', { children: ['tv', { children: ['__PAGE__', {}, null, null, 0] }, null, null, 0] }, null, 'refetch', 16]));
const tvRsc = `/tv?refresh=15&_rsc=${createHash('sha256').update(`0,0,${tvTree},0`).digest().subarray(0, 12).toString('base64url')}`;
const rscHeaders = { rsc: '1', 'next-router-state-tree': tvTree };
const body = `3.${randomBytes(32).toString('hex')}.${Date.now()}`;
const id = body.split('.')[1];
const key = createHmac('sha256', WORKER_TEST_AUTH_SECRET).update('fl/session').digest();
const cookie = `fl_session=${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
try {
  const [tokens] = await sql`select count(*)::int as count from oauth_tokens`;
  assert.equal(tokens.count, 0, 'Worker QA requires a fixture with no provider tokens');
  for (const path of ['/', '/tv', '/?view=progress', '/about', '/privacy', '/connect']) {
    const r = await read(path);
    assert.equal(r.status, 200, path);
    assert.doesNotMatch(r.text, /Application error|Internal Server Error/, path);
    console.log('GET', path, r.status);
  }
  const home = [await read('/'), await read('/')];
  assertFreshHit(...home, 'GET /');
  const tv = [await read(tvRsc, { headers: rscHeaders }), await read(tvRsc, { headers: rscHeaders })];
  assert.equal(tv[0].status, 200, 'RSC refresh of /tv');
  assert.match(tv[0].headers.get('content-type') ?? '', /text\/x-component/);
  assertFreshHit(...tv, 'RSC refresh of /tv');
  const tvDocument = await read('/tv');
  assert.match(tvDocument.headers.get('content-type') ?? '', /text\/html/, 'a document request never gets the cached RSC payload');
  const queried = await read('/?x=private-marker');
  assert.notEqual(queried.headers.get('x-page-cache'), 'hit', 'an unknown query is never served from the cache');
  assert.ok(!(await read('/')).text.includes('private-marker'), 'an unknown query never reaches the cached page');
  console.log('PASS page cache: hits with fresh nonces for / and the /tv RSC refresh; unknown query bypasses');
  const unauth = await read('/me');
  assert.ok([302, 303, 307].includes(unauth.status));
  await sql`insert into users(id,display_name) values ('worker-session-fixture','Fixture Member')`;
  await sql`insert into sessions(id,user_id,expires_at) values (${id},'worker-session-fixture',now()+interval '1 day')`;
  const me = await read('/me', { headers: { cookie } });
  assert.equal(me.status, 200);
  assert.ok(me.text.includes('Fixture Member'));
  const signedHome = await read('/', { headers: { cookie } });
  assert.equal(signedHome.status, 200);
  assert.notEqual(signedHome.headers.get('x-page-cache'), 'hit', 'a signed-in GET / is never served from the cache');
  assert.ok(signedHome.text.includes('My dashboard'), 'the signed-in page shows the member header');
  const afterSigned = await read('/');
  assert.ok(!afterSigned.text.includes('My dashboard'), 'an anonymous GET / after it carries no signed-in marks');
  console.log('PASS page cache: a signed-in render is neither served from nor stored in the cache');
  // Read a real text[] through Drizzle in the Worker; an incorrect parser fails .filter() in /me.
  await sql`insert into oauth_tokens(user_id,provider,refresh_token,granted_scopes,sync_lease_until)
  values ('worker-session-fixture','google','unused-fixture',array['scope,comma','scope"quote','scope\\slash'],now()+interval '1 hour')`;
  const arrays = await read('/me', { headers: { cookie } });
  assert.equal(arrays.status, 200);
  // The Data access row (app/me/ConnectionPanel.tsx) filters the array; none of the fixture scopes is a data scope.
  assert.ok(arrays.text.includes('0 of 3 granted'));
  await sql`delete from oauth_tokens where user_id='worker-session-fixture'`;
  const profile = await read('/api/me/profile', { method: 'POST', headers: { cookie, origin: base }, body: new URLSearchParams({ displayName: 'Renamed Fixture' }) });
  assert.equal(profile.status, 303);
  assert.equal((await sql`select display_name from users where id='worker-session-fixture'`)[0].display_name, 'Renamed Fixture');
  const refused = await read('/api/me/profile', { method: 'POST', headers: { cookie, origin: 'https://wrong.example' }, body: new URLSearchParams({ displayName: 'Forbidden' }) });
  assert.equal(refused.status, 403);
  const concurrent = await Promise.all(Array.from({ length: 8 }, () => read('/me', { headers: { cookie } })));
  assert.ok(concurrent.every(r => r.status === 200));
  const logout = await read('/api/auth/logout', { method: 'POST', headers: { cookie, origin: base } });
  assert.equal(logout.status, 303);
  assert.equal((await sql`select count(*)::int as count from sessions where id=${id}`)[0].count, 0);
  const revoked = await read('/me', { headers: { cookie } });
  assert.ok([302, 303, 307].includes(revoked.status));
  const staleWrite = await read('/api/me/profile', { method: 'POST', headers: { cookie, origin: base }, body: new URLSearchParams({ displayName: 'Replay' }) });
  assert.equal(staleWrite.status, 401);
  // Re-seed only a synthetic session, then exercise the app's real transaction/advisory lock/cascades.
  await sql`insert into sessions(id,user_id,expires_at) values (${id},'worker-session-fixture',now()+interval '1 day')`;
  await sql`insert into identities(provider,provider_user_id,user_id) values ('apple','worker-fixture','worker-session-fixture')`;
  await sql`insert into daily_metrics(user_id,date,source,steps) values ('worker-session-fixture',current_date,'apple',1234)`;
  const disconnected = await read('/api/me/disconnect', { method: 'POST', headers: { cookie, origin: base } });
  assert.equal(disconnected.status, 303);
  for (const table of ['sessions', 'identities', 'daily_metrics']) {
    const [{ count }] = await sql.unsafe(`select count(*)::int as count from ${table} where user_id='worker-session-fixture'`);
    assert.equal(count, 0, table);
  }
  const sync = await read('/api/sync', { headers: { authorization: `Bearer ${WORKER_TEST_CRON_SECRET}` } });
  assert.equal(sync.status, 200);
  assert.equal(JSON.parse(sync.text).synced, 0);
  await new Promise(r => setTimeout(r, 500));
  const live = await sql`select state,count(*)::int as count from pg_stat_activity where usename='friends_app' group by state`;
  assert.equal(live.length, 0);
  // Last, because it fills this address's page bucket for ten seconds.
  let tooMany = null;
  for (let i = 0; i < 150 && !tooMany; i++) {
    const r = await read(`/no-such-page-${i}`);
    if (r.status === 429) tooMany = r;
  }
  assert.ok(tooMany, 'the page limiter refuses renders past its limit');
  assert.equal(tooMany.headers.get('retry-after'), '15');
  assert.equal(tooMany.headers.get('cache-control'), 'no-store');
  assert.ok(tooMany.text.includes('<meta http-equiv="refresh" content="15">'));
  console.log('PASS page limiter: refuses with the self-reloading 429 page');
  console.log('PASS: profile CRUD, array decoding, transactional deletion/cascades, CSRF rejection, 8 concurrent authenticated requests, logout/replay rejection, zero-token sync, request-connection cleanup');
}
finally {
  try {
    await sql`delete from users where id='worker-session-fixture'`;
  }
  finally {
    await sql.end({ timeout: 5 });
  }
}
