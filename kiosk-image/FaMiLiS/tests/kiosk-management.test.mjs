import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { mutateKiosk, bulkKiosks, kioskAccess } from '../server/kioskAssignments.js';

const source = readFileSync(new URL('../server/server.js', import.meta.url), 'utf8');
function route(method, path, pool, extras = {}) {
  const start = source.indexOf(`  app.${method}("${path}"`);
  assert.ok(start >= 0);
  const end = source.indexOf('\n  });', start) + 6;
  let handler;
  const middleware = () => {};
  vm.runInNewContext(source.slice(start, end), {
    app: { [method]: (_path, ...handlers) => { handler = handlers.at(-1); } },
    pool, requireAuth: middleware, requireAdmin: middleware, requireTabAccess: () => middleware, mutateKiosk, publishKioskAccess: async () => {}, console,
    toIsoOrNull: value => value == null ? null : new Date(value).toISOString(),
    ...extras,
  });
  return handler;
}
function response() {
  return { code: 200, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
}

function database(users, kiosks = []) {
  const events = [];
  const connection = {
    beginTransaction: async () => events.push('begin'), commit: async () => events.push('commit'),
    rollback: async () => events.push('rollback'), release: () => events.push('release'),
    query: async (sql, params = []) => {
      if (sql.startsWith('SELECT user_id')) return [users];
      if (sql.startsWith('SELECT kiosk_number')) return [kiosks];
      events.push({ sql, params });
      return [{ affectedRows: 1 }];
    },
  };
  return { events, getConnection: async () => connection };
}
const taster = (id, number = null) => ({ user_id: id, role: 'tester', is_active: 1, kiosk_number: number });

test('kiosk binding rejects malformed numbers before touching the database', async () => {
  const db = database([taster(7)]);
  const handler = route('patch', '/api/users/:userId/kiosk-number', db);
  for (const value of [undefined, 0, -1, 1.5, '001', 61, 1000000]) {
    const res = response();
    await handler({ params: { userId: 7 }, body: { kioskNumber: value } }, res);
    assert.equal(res.code, 400);
  }
  assert.equal(db.events.length, 0);
});

test('disabled kiosk numbers and occupied kiosks cannot be assigned', async () => {
  for (const [users, kiosks, message] of [
    [[taster(7)], [{ kiosk_number: 1, enabled: 0 }], /disabled/],
    [[taster(7), taster(8, 1)], [{ kiosk_number: 1, enabled: 1 }], /already bound/],
  ]) {
    const db = database(users, kiosks);
    await assert.rejects(mutateKiosk(db, { userId: 7, number: 1 }), message);
    assert.ok(db.events.includes('rollback'));
    assert.ok(!db.events.includes('commit'));
    assert.equal(db.events.at(-1), 'release');
  }
});

test('ending a session disables its kiosk and releases the taster atomically', async () => {
  const db = database([taster(7, 1)], [{ kiosk_number: 1, enabled: 1 }]);
  const result = await mutateKiosk(db, { userId: 7, releaseUser: true, enabled: false });
  assert.deepEqual(result, { kioskNumber: 1, affected: [7] });
  assert.ok(db.events.some(e => e.sql?.startsWith('UPDATE kiosk_assignments') && e.params[0] === 0));
  assert.ok(db.events.some(e => e.sql?.includes('kiosk_number = NULL') && e.params[0] === 7));
  assert.equal(db.events.at(-2), 'commit');
});

test('logout/offline releases the binding without re-enabling a disabled kiosk', async () => {
  const db = database([taster(7, 1)], [{ kiosk_number: 1, enabled: 0 }]);
  await mutateKiosk(db, { userId: 7, releaseUser: true });
  assert.ok(db.events.some(e => e.sql?.includes('kiosk_number = NULL')));
  assert.ok(!db.events.some(e => e.sql?.startsWith('UPDATE kiosk_assignments')));
});

test('an empty disabled kiosk can be re-enabled without binding a user', async () => {
  const db = database([taster(7)], [{ kiosk_number: 1, enabled: 0 }]);
  await mutateKiosk(db, { number: 1, enabled: true });
  assert.ok(db.events.some(e => e.sql?.startsWith('UPDATE kiosk_assignments') && e.params[0] === 1));
  assert.ok(!db.events.some(e => e.sql?.startsWith('UPDATE users')));
});

test('profile and history always query the authenticated owner', async () => {
  const calls = [];
  const handler = route('get', '/api/tester/profile', { query: async (sql, params) => {
    calls.push({ sql, params });
    return calls.length === 1 ? [[{ username: 'Own account' }]] : [[{ id: 10 }, { id: 9 }]];
  } });
  const res = response();
  await handler({ auth: { id: 7 }, query: { userId: 99 }, body: { userId: 99 } }, res);
  assert.equal(res.code, 200);
  assert.ok(calls.every(call => call.params[0] === 7));
  assert.match(calls[1].sql, /WHERE s.user_id = \?/);
  assert.equal(res.body.history.length, 2);
});

test('merged submission commits ratings and completion together and rolls back failures', async () => {
  for (const fail of [false, true]) {
    const events = [];
    const connection = {
      beginTransaction: async () => events.push('begin'),
      query: async sql => {
        events.push(sql);
        if (sql.includes('SELECT session_id')) return [[{ session_id: 10 }]];
        if (fail && sql.includes('UPDATE sessions')) throw new Error('DB unavailable');
        return [{}];
      },
      commit: async () => events.push('commit'), rollback: async () => events.push('rollback'), release: () => events.push('release'),
    };
    const handler = route('post', '/api/sessions/:sessionId/survey', { getConnection: async () => connection });
    const res = response();
    await handler({ params: { sessionId: '10' }, body: { colorRating: 7, flavorAromaRating: 6, saltSweetRating: 5, textureRating: 8, finalOverallRating: 7 } }, res);
    assert.equal(res.code, fail ? 500 : 200);
    assert.equal(events.includes('commit'), !fail);
    assert.equal(events.includes('rollback'), fail);
    assert.equal(events.at(-1), 'release');
  }
});

test('automatic assignment skips occupied and disabled numbers and preserves existing bindings', async () => {
  for (const existing of [null, 7]) {
    const db = database([taster(1, 1), taster(2, 3), taster(7, existing)], [{ kiosk_number: 2, enabled: 0 }]);
    const result = await mutateKiosk(db, { userId: 7, auto: true });
    assert.equal(result.kioskNumber, existing ?? 4);
    assert.ok(db.events.includes('commit'));
  }
});

test('profile and history presence labels take precedence over stale completed state', () => {
  const monitor = readFileSync(new URL('../src/pages/VideoMonitoring.tsx', import.meta.url), 'utf8');
  const start = monitor.indexOf('function workflowLabel(');
  const end = monitor.indexOf('\nfunction KioskTestInfo', start);
  // Strip only the function's TypeScript annotations for the isolated behavioral check.
  const code = monitor.slice(start, end).replace('kiosk: RemoteKiosk', 'kiosk').replace('): string {', ') {');
  const context = {};
  vm.runInNewContext(code, context);
  assert.equal(context.workflowLabel({ connectionState: 'idle', status: 'completed', workflowStage: 'profile' }), 'Viewing profile');
  assert.equal(context.workflowLabel({ connectionState: 'idle', status: 'completed', workflowStage: 'history' }), 'Viewing test history');
  assert.equal(context.workflowLabel({ connectionState: 'offline', workflowStage: 'profile' }), 'Not logged in');
});



test('disabling a kiosk pauses access without ending the recording', async () => {
  const events = [];
  const handler = route('patch', '/api/users/:userId/kiosk-controls', { query: async () => [{}] }, {
    getAccessRow: async () => ({ role: 'tester', kiosk_number: 1, kiosk_enabled: 1, camera_enabled: 1 }),
    mutateKiosk: async (_pool, change) => events.push(change),
    invalidateAccessCache: () => {},
    endLiveSessionsForUser: async () => { throw new Error('Disabling the kiosk must preserve the active recording'); },
    testerSockets: () => [{ emit: (event, data) => events.push({ event, data }) }],
    io: { to: () => ({ emit() {} }) }, ADMIN_PRESENCE_ROOM: 'admins',
  });
  const res = response();
  await handler({ params: { userId: '7' }, body: { kioskEnabled: false } }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.endedSessions, 0);
  assert.equal(events[0].enabled, false);
  assert.equal(events[1].data.kioskEnabled, false);
});

test('operator monitoring honors configured permissions without granting user administration', async () => {
  const begin = source.indexOf('async function canAccessTabs(');
  const end = source.indexOf('\nconst canMonitor', begin);
  for (const monitor of [true, false]) {
    const context = {
      poolPromise: Promise.resolve({ query: async () => [[{ setting_value: { roleTabAccess: { staff: monitor ? ['food', 'monitor'] : ['food'] } } }]] }),
      DEFAULT_PREFERENCES: { roleTabAccess: { staff: ['food', 'monitor'] } },
    };
    vm.runInNewContext(source.slice(begin, end), context);
    assert.equal(await context.canAccessTabs('staff', ['monitor']), monitor);
    assert.equal(await context.canAccessTabs('staff', ['users']), false);
    assert.equal(await context.canAccessTabs('admin', ['monitor']), true);
  }
});

test('bulk enable and disable create 001–030 and update existing kiosks without changing bindings', async () => {
  for (const action of ['enable-all', 'disable-all']) {
    const db = database([taster(7, 30)], [{ kiosk_number: 30, enabled: 0 }]);
    const result = await bulkKiosks(db, action);
    assert.deepEqual(result.affected, [7]);
    const inserts = db.events.find(event => event.sql?.startsWith('INSERT')).params[0];
    assert.deepEqual(inserts.map(row => row[0]), Array.from({ length: 30 }, (_, index) => index + 1));
    assert.ok(inserts.every(row => row[1] === (action === 'enable-all' ? 1 : 0)));
    const update = db.events.find(event => event.sql?.startsWith('UPDATE'));
    assert.equal(update.sql, 'UPDATE kiosk_assignments SET enabled = ?');
    assert.equal(update.params[0], action === 'enable-all' ? 1 : 0);
    assert.equal(db.events.at(-2), 'commit');
  }
});

test('unbind all preserves kiosk availability and releases every assigned user', async () => {
  const db = database([taster(7, 1), taster(8, 30), taster(9)], [{ kiosk_number: 1, enabled: 0 }]);
  const result = await bulkKiosks(db, 'unbind-all');
  assert.deepEqual(result.affected, [7, 8]);
  assert.deepEqual(db.events.filter(event => event.sql).map(event => event.sql), ['UPDATE users SET kiosk_number = NULL WHERE kiosk_number IS NOT NULL']);
  await assert.rejects(bulkKiosks(db, 'unknown'), /Unknown kiosk action/);
});

test('bulk failures roll back rather than leaving a partially enabled set', async () => {
  const events = [];
  const pool = { getConnection: async () => ({
    beginTransaction: async () => events.push('begin'),
    query: async sql => { if (sql.startsWith('SELECT')) return [[]]; throw new Error('write failure'); },
    commit: async () => events.push('commit'), rollback: async () => events.push('rollback'), release: () => events.push('release'),
  }) };
  await assert.rejects(bulkKiosks(pool, 'enable-all'), /write failure/);
  assert.deepEqual(events, ['begin', 'rollback', 'release']);
});

test('only an explicitly disabled registered kiosk reports disabled access', () => {
  for (const row of [{}, { kiosk_number: null, registry_enabled: null }, { kiosk_number: 1, registry_enabled: null, kiosk_enabled: 0 }]) {
    assert.equal(kioskAccess(row).kioskState, 'unassigned');
    assert.equal(kioskAccess(row).kioskNumber, null);
  }
  assert.equal(kioskAccess({ kiosk_number: 1, registry_enabled: 0 }).kioskState, 'disabled');
  assert.equal(kioskAccess({ kiosk_number: 1, registry_enabled: 1 }).kioskState, 'enabled');
});

test('unbound containers retain kiosk identities and ignore stale user names and streams', () => {
  const monitor = readFileSync(new URL('../src/pages/VideoMonitoring.tsx', import.meta.url), 'utf8');
  const begin = monitor.indexOf('  const allKiosks: RemoteKiosk[] =');
  const end = monitor.indexOf('  const filteredKiosks =', begin);
  const code = monitor.slice(begin, end).replace('const allKiosks: RemoteKiosk[]', 'globalThis.allKiosks');
  const context = {
    registeredKiosks: [{ number: 1, userId: null, enabled: true }, { number: 2, userId: 8, enabled: false }],
    accountByTester: new Map([[7, { username: 'Previous taster' }], [8, { username: 'Assigned taster' }]]),
    presenceByTester: new Map(), emptyStream: {},
    remoteKiosks: [{ testerId: 7, peerId: 'old-peer', stream: { stale: true }, status: 'recording' }],
  };
  vm.runInNewContext(code, context);
  assert.equal(context.allKiosks[0].peerId, 'kiosk:1');
  assert.equal(context.allKiosks[0].accountName, 'No User');
  assert.equal(context.allKiosks[0].stream, context.emptyStream);
  assert.equal(context.allKiosks[0].testerId, undefined);
  assert.equal(context.allKiosks[1].accountName, 'Assigned taster');
  assert.equal(context.allKiosks[1].kioskEnabled, false);
});

test('existing operators automatically receive statistics access even with older saved preferences', async () => {
  const begin = source.indexOf('async function canAccessTabs(');
  const end = source.indexOf('\nconst canMonitor', begin);
  const context = {
    poolPromise: Promise.resolve({ query: async () => [[{ setting_value: { roleTabAccess: { staff: ['food'], tester: [] } } }]] }),
    DEFAULT_PREFERENCES: { roleTabAccess: { staff: ['food'] } },
  };
  vm.runInNewContext(source.slice(begin, end), context);
  assert.equal(await context.canAccessTabs('staff', ['stats']), true);
  assert.equal(await context.canAccessTabs('tester', ['stats']), false);
  assert.equal(await context.canAccessTabs('staff', ['users']), false);
});

test('assignment and automatic allocation cannot exceed kiosk 060', async () => {
  const db = database([taster(7)]);
  await assert.rejects(mutateKiosk(db, { number: 61, userId: 7 }), /whole-number kiosk ID from 001 to 060/);
  const full = database([...Array.from({ length: 60 }, (_, index) => taster(index + 1, index + 1)), taster(99)]);
  await assert.rejects(mutateKiosk(full, { userId: 99, auto: true }), /whole-number kiosk ID from 001 to 060/);
  assert.ok(!full.events.includes('commit'));
});

test('deleting an assigned kiosk releases its owner and removes its ID in one transaction', async () => {
  const db = database([taster(7, 1)], [{ kiosk_number: 1, enabled: 1 }]);
  const result = await mutateKiosk(db, { number: 1, remove: true });
  assert.deepEqual(result.affected, [7]);
  const writes = db.events.filter(event => event.sql);
  assert.equal(writes[0].sql, 'UPDATE users SET kiosk_number = NULL WHERE kiosk_number = ?');
  assert.equal(writes[1].sql, 'DELETE FROM kiosk_assignments WHERE kiosk_number = ?');
  assert.deepEqual(writes[1].params, [1]);
  assert.equal(db.events.at(-2), 'commit');
  await assert.rejects(mutateKiosk(database([]), { number: 2, remove: true }), error => error.status === 404);
});

test('delete route ends the released taster session and publishes the change', async () => {
  const events = [];
  const db = database([taster(7, 1)], [{ kiosk_number: 1, enabled: 1 }]);
  const handler = route('delete', '/api/kiosk-assignments/:number', db, {
    invalidateAccessCache: () => events.push('invalidate'),
    endLiveSessionsForUser: async (_pool, id) => events.push(['end', id]),
    removeTesterFromRooms: id => events.push(['remove', id]),
    publishKioskAccess: async ids => events.push(['publish', ...ids]),
  });
  const res = response();
  await handler({ params: { number: '1' } }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(events, ['invalidate', ['end', 7], ['remove', 7], ['publish', 7]]);
});

test('operator analytics can be unchecked and remains denied after saved preferences reload', async () => {
  const stored = { operatorStatsDefaultApplied: true, roleTabAccess: { staff: ['food'] } };
  const pool = { query: async () => [[{ setting_value: JSON.stringify(stored) }]] };
  const context = { poolPromise: Promise.resolve(pool), pool, DEFAULT_PREFERENCES: { roleTabAccess: { staff: ['food', 'stats'] } } };
  const begin = source.indexOf('async function canAccessTabs(');
  vm.runInNewContext(source.slice(begin, source.indexOf('\nconst canMonitor', begin)), context);
  const preferencesBegin = source.indexOf('  async function readPreferences()');
  vm.runInNewContext(source.slice(preferencesBegin, source.indexOf('  async function hasRoleTabAccess', preferencesBegin)), context);
  assert.equal(await context.canAccessTabs('staff', ['stats']), false);
  assert.equal((await context.readPreferences()).roleTabAccess.staff.includes('stats'), false);
  delete stored.operatorStatsDefaultApplied;
  assert.equal((await context.readPreferences()).roleTabAccess.staff.includes('stats'), true);
});

test('assignment dropdown puts online tasters before offline tasters', () => {
  const component = readFileSync(new URL('../src/components/KioskAssignments.tsx', import.meta.url), 'utf8');
  const line = component.split('\n').find(line => line.includes('const sortedTasters ='));
  const context = { tasters: [{ id: 1, username: 'Alice', online: false }, { id: 2, username: 'Zoe', online: true }, { id: 3, username: 'Bob', online: true }] };
  vm.runInNewContext(line.replace('const sortedTasters', 'globalThis.sortedTasters'), context);
  assert.deepEqual(Array.from(context.sortedTasters, taster => taster.id), [3, 2, 1]);
});


test('taster cannot end an enabled kiosk session or mutate its assignment', async () => {
  const handler = route('post', '/api/tester/end-session', {}, {
    getAccessRow: async () => ({ registry_enabled: 1, camera_enabled: 1 }),
    endLiveSessionsForUser: () => assert.fail('must not end enabled session'),
  });
  const res = response();
  await handler({ auth: { id: 7, role: 'tester' } }, res);
  assert.equal(res.code, 403);
});

test('disabled taster can exit without unbinding or changing kiosk availability', async () => {
  let ended = false;
  const handler = route('post', '/api/tester/end-session', {}, {
    getAccessRow: async () => ({ registry_enabled: 0 }),
    mutateKiosk: () => assert.fail('must preserve assignment'),
    endLiveSessionsForUser: async () => { ended = true; },
    removeTesterFromRooms: () => {},
  });
  const res = response();
  await handler({ auth: { id: 7, role: 'tester' } }, res);
  assert.equal(res.code, 200);
  assert.equal(ended, true);
});

test('emergency stop commits incomplete sessions and revocation before notifying clients', async () => {
  const events = [];
  const connection = {
    beginTransaction: async () => events.push('begin'),
    query: async sql => { events.push(sql); return [{ affectedRows: 2 }]; },
    commit: async () => events.push('commit'),
    rollback: async () => events.push('rollback'), release: () => {},
  };
  let disconnected = false;
  const handler = route('post', '/api/kiosks/emergency-stop', { getConnection: async () => connection }, {
    invalidateAccessCache: () => {}, testerReconnectTimers: new Map(), sessionLastFrameActivity: new Map(), rooms: new Map(),
    io: { emit: name => events.push(name), sockets: { sockets: new Map([['tester', {
      data: { auth: { role: 'tester' } }, disconnect: () => { disconnected = true; },
    }]]) } },
  });
  const res = response();
  await handler({}, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.interruptedSessions, 2);
  assert.match(events[1], /access_revoked_at/);
  assert.match(events[1], /kiosk_number = CASE WHEN role = 'tester' THEN NULL ELSE kiosk_number END/);
  assert.match(events[2], /admin_end_reason = 'emergency-stop' WHERE status = 'active'/);
  assert.match(events[3], /UPDATE testing_rooms SET status = 'completed', ended_at = NOW\(\) WHERE status = 'active'/);
  assert.ok(events.indexOf('commit') < events.indexOf('emergency-stop'));
  assert.equal(disconnected, true);
});


test('explicit logout releases the assignment and publishes it; offline cleanup preserves it', async () => {
  const start = source.indexOf('async function releaseKioskUser(');
  const end = source.indexOf("\nio.on('connection'", start);
  for (const unbind of [true, false]) {
    const calls = [];
    const context = {
      poolPromise: Promise.resolve({}),
      endLiveSessionsForUser: async () => calls.push('end'),
      mutateKiosk: async (_pool, options) => {
        assert.equal(options.userId, 7);
        assert.equal(options.releaseUser, true);
        assert.equal(options.enabled, undefined);
        calls.push('unbind');
        return { affected: [7] };
      },
      publishKioskAccess: async () => calls.push('publish'),
      removeTesterFromRooms: () => calls.push('remove'),
    };
    vm.runInNewContext(source.slice(start, end) + ';this.release = releaseKioskUser;', context);
    await context.release(7, { unbind });
    assert.deepEqual(calls, unbind ? ['end', 'unbind', 'publish', 'remove'] : ['end', 'remove']);
  }
});

test('logout route requests unbinding for tasters', async () => {
  let released = false;
  const handler = route('post', '/api/logout', {}, {
    releaseKioskUser: async (id, options) => { assert.equal(id, 7); assert.equal(options.unbind, true); released = true; },
    testerPresenceDisconnectTimers: new Map(), testerPresenceSockets: new Map(),
    emitTesterPresenceSnapshot: () => {}, ADMIN_PRESENCE_ROOM: 'admins', AUTH_COOKIE_NAME: 'session',
    io: { to: () => ({ emit: () => {} }) },
  });
  const res = response();
  res.clearCookie = () => {};
  await handler({ auth: { id: 7, role: 'tester' }, headers: {} }, res);
  assert.equal(res.code, 200);
  assert.equal(released, true);
});


test('camera-disabled taster can end session without releasing assignment', async () => {
  let ended = false;
  const handler = route('post', '/api/tester/end-session', {}, {
    getAccessRow: async () => ({ registry_enabled: 1, camera_enabled: 0 }),
    mutateKiosk: () => assert.fail('must preserve assignment'),
    endLiveSessionsForUser: async () => { ended = true; },
    removeTesterFromRooms: () => {},
  });
  const res = response();
  await handler({ auth: { id: 7, role: 'tester' } }, res);
  assert.equal(res.code, 200);
  assert.equal(ended, true);
});


test('camera toggle preserves the active session and notifies the taster', async () => {
  const events = [];
  const handler = route('patch', '/api/users/:userId/kiosk-controls', { query: async () => [{}] }, {
    getAccessRow: async () => ({ role: 'tester', kiosk_enabled: 1, camera_enabled: 1 }),
    invalidateAccessCache: () => {},
    endLiveSessionsForUser: () => assert.fail('camera toggle must not end the session'),
    testerSockets: () => [{ emit: (name, data) => events.push({ name, data }) }],
    ADMIN_PRESENCE_ROOM: 'admins', io: { to: () => ({ emit: () => {} }) },
  });
  for (const cameraEnabled of [false, true]) {
    const res = response();
    await handler({ params: { userId: '7' }, body: { cameraEnabled } }, res);
    assert.equal(res.code, 200);
    assert.equal(res.body.endedSessions, 0);
    assert.equal(events.at(-1).data.cameraEnabled, cameraEnabled);
  }
});

test('kiosk assignment accepts the extended range and rejects invalid IDs', async () => {
  for (const number of [1, 30, 31, 60]) {
    const db = database([taster(7)]);
    assert.equal((await mutateKiosk(db, { number, userId: 7 })).kioskNumber, number);
  }
  for (const number of [-1, 0, 61, 100, 1.5, NaN, Infinity]) {
    const db = database([taster(7)]);
    await assert.rejects(mutateKiosk(db, { number, userId: 7 }), /whole-number kiosk ID from 001 to 060/);
  }
});

test('manually added kiosks start disabled without changing existing kiosk states', async () => {
  for (const number of [1, 31, 60]) {
    const db = database([]);
    const handler = route('patch', '/api/kiosk-assignments/:number', db);
    const res = response();
    await handler({ params: { number: String(number) }, body: { userId: null } }, res);
    assert.equal(res.code, 200);
    const insert = db.events.find(e => e.sql?.startsWith('INSERT IGNORE INTO kiosk_assignments'));
    assert.deepEqual(insert.params, [number, 0]);
    assert.ok(!db.events.some(e => e.sql?.startsWith('UPDATE kiosk_assignments')));
  }
  const db = database([], [{ kiosk_number: 31, enabled: 1 }]);
  await mutateKiosk(db, { number: 31, userId: null });
  assert.ok(!db.events.some(e => e.sql?.startsWith('UPDATE kiosk_assignments')));
});
