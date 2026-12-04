// All binding mutations lock users first, then kiosk numbers, in a consistent order.
export async function mutateKiosk(pool, { number, userId, enabled, auto = false, releaseUser = false, remove = false }) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [users] = await connection.query('SELECT user_id, role, is_active, kiosk_number FROM users ORDER BY user_id FOR UPDATE');
    const [kiosks] = await connection.query('SELECT kiosk_number, enabled FROM kiosk_assignments ORDER BY kiosk_number FOR UPDATE');
    const user = userId == null ? null : users.find(u => Number(u.user_id) === Number(userId) && u.role === 'tester');
    const fail = message => { throw Object.assign(new Error(message), { status: 409 }); };
    if (userId != null && !user) fail('Taster not found.');
    if (releaseUser) number = user.kiosk_number;
    if (auto) {
      number = user.kiosk_number;
      if (number == null) {
        number = 1;
        const unavailable = new Set([...users.filter(u => u.kiosk_number != null).map(u => Number(u.kiosk_number)), ...kiosks.filter(k => !k.enabled).map(k => Number(k.kiosk_number))]);
        while (unavailable.has(number)) number++;
      }
    }
    if (number != null && (!Number.isInteger(number) || number < 1 || number > 60)) fail('Enter a whole-number kiosk ID from 001 to 060.');
    const kiosk = kiosks.find(k => Number(k.kiosk_number) === number);
    const owner = users.find(u => u.kiosk_number != null && Number(u.kiosk_number) === number);
    if (remove) {
      if (!kiosk) throw Object.assign(new Error('Kiosk not found.'), { status: 404 });
      await connection.query('UPDATE users SET kiosk_number = NULL WHERE kiosk_number = ?', [number]);
      await connection.query('DELETE FROM kiosk_assignments WHERE kiosk_number = ?', [number]);
      await connection.commit();
      return { kioskNumber: number, affected: owner ? [Number(owner.user_id)] : [] };
    }
    if (number != null) {
      if (user && !releaseUser && enabled === undefined) {
        if (!user.is_active) fail('This taster account is inactive.');
        if (kiosk && !kiosk.enabled) fail('This kiosk is disabled. Re-enable it before assigning a taster.');
        if (owner && Number(owner.user_id) !== Number(userId)) fail('This kiosk is already bound to another account. Select No user first.');
      }
      // Manually added kiosks start off; assigning a taster retains the allocation flow.
      await connection.query('INSERT IGNORE INTO kiosk_assignments (kiosk_number, enabled) VALUES (?, ?)', [number, user && !releaseUser ? 1 : 0]);
      if (enabled !== undefined) await connection.query('UPDATE kiosk_assignments SET enabled = ? WHERE kiosk_number = ?', [enabled ? 1 : 0, number]);
    }
    const affected = new Set();
    if (releaseUser || (user && number == null)) {
      await connection.query('UPDATE users SET kiosk_number = NULL WHERE user_id = ?', [userId]);
      affected.add(Number(userId));
    } else if (user && enabled === undefined) {
      await connection.query('UPDATE users SET kiosk_number = ?, kiosk_enabled = 1 WHERE user_id = ?', [number, userId]);
      affected.add(Number(userId));
    } else if (userId == null && enabled === undefined && owner) {
      await connection.query('UPDATE users SET kiosk_number = NULL WHERE user_id = ?', [owner.user_id]);
      affected.add(Number(owner.user_id));
    }
    if (owner) affected.add(Number(owner.user_id));
    await connection.commit();
    return { kioskNumber: number, affected: [...affected] };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}

export async function bulkKiosks(pool, action) {
  if (!['enable-all', 'disable-all', 'unbind-all'].includes(action)) {
    throw Object.assign(new Error('Unknown kiosk action.'), { status: 400 });
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [users] = await connection.query('SELECT user_id, role, is_active, kiosk_number FROM users ORDER BY user_id FOR UPDATE');
    await connection.query('SELECT kiosk_number, enabled FROM kiosk_assignments ORDER BY kiosk_number FOR UPDATE');
    const affected = users.filter(user => user.kiosk_number != null).map(user => Number(user.user_id));
    if (action === 'unbind-all') {
      await connection.query('UPDATE users SET kiosk_number = NULL WHERE kiosk_number IS NOT NULL');
    } else {
      const enabled = action === 'enable-all' ? 1 : 0;
      await connection.query('INSERT IGNORE INTO kiosk_assignments (kiosk_number, enabled) VALUES ?', [Array.from({ length: 30 }, (_, index) => [index + 1, enabled])]);
      await connection.query('UPDATE kiosk_assignments SET enabled = ?', [enabled]);
    }
    await connection.commit();
    return { affected };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}

export function kioskAccess(row) {
  const assigned = row.kiosk_number != null && row.registry_enabled != null;
  const kioskState = !assigned ? 'unassigned' : Number(row.registry_enabled) === 0 ? 'disabled' : 'enabled';
  return { kioskNumber: assigned ? Number(row.kiosk_number) : null, kioskState,
    kioskEnabled: kioskState === 'enabled', cameraEnabled: Boolean(row.camera_enabled) };
}
