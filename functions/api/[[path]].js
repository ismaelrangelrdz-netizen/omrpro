export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\//, '');

  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Actor-Name',
    'Content-Type': 'application/json; charset=utf-8'
  };

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const json = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: corsHeaders });

  if (!env.DB) {
    return json({ error: 'Base de datos D1 (binding DB) no configurada.' }, 500);
  }

  const encoder = new TextEncoder();
  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', encoder.encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  const secretKey = env.JWT_SECRET || 'omr-pro-secreto-2026-cambiar-en-cloudflare';

  async function signToken(payloadObj) {
    const payloadB64 = btoa(unescape(encodeURIComponent(JSON.stringify(payloadObj))));
    const sig = await sha256(`${payloadB64}.${secretKey}`);
    return `${payloadB64}.${sig}`;
  }

  async function verifyToken(authHeader) {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const expectedSig = await sha256(`${parts[0]}.${secretKey}`);
    if (parts[1] !== expectedSig) return null;
    try {
      const payload = JSON.parse(decodeURIComponent(escape(atob(parts[0]))));
      if (!payload.exp || Date.now() > payload.exp) return null;
      return payload;
    } catch {
      return null;
    }
  }

  function mergeById(localArr, remoteArr, deletedMap = {}) {
    const map = new Map();
    const now = Date.now();
    (Array.isArray(remoteArr) ? remoteArr : []).forEach(item => {
      if (item && item.id) {
        const delTs = deletedMap[item.id] || 0;
        if (!delTs || (item._updatedAt || 0) > delTs) map.set(item.id, item);
      }
    });
    (Array.isArray(localArr) ? localArr : []).forEach(item => {
      if (!item || !item.id) return;
      const delTs = deletedMap[item.id] || 0;
      const lTs = item._updatedAt || 0;
      if (delTs && lTs <= delTs) return;
      const existing = map.get(item.id);
      if (!existing || lTs >= (existing._updatedAt || 0)) {
        map.set(item.id, {
          ...item,
          thumbnail: item.thumbnail || (existing && existing.thumbnail) || '',
          _updatedAt: lTs || now
        });
      }
    });
    return Array.from(map.values());
  }

  try {
    if (path === 'login' && request.method === 'POST') {
      const body = await request.json();
      const username = String(body.username || '').trim().toUpperCase();
      const password = String(body.password || '').trim();
      const operatorName = String(body.operatorName || '').trim() || 'Docente';

      if (!username || !password) {
        return json({ error: 'Ingresa usuario y contraseña.' }, 400);
      }

      const adminUser = (env.ADMIN_USER || 'ADMIN').trim().toUpperCase();
      const adminPass = (env.ADMIN_PASS || 'Admin2026!').trim();

      if (username === adminUser) {
        if (password !== adminPass) {
          return json({ error: 'Contraseña de administrador incorrecta.' }, 401);
        }
        const token = await signToken({
          role: 'admin',
          room: 'ADMIN',
          exp: Date.now() + 12 * 60 * 60 * 1000
        });
        return json({ ok: true, role: 'admin', room: 'ADMIN', token });
      }

      const roomRow = await env.DB.prepare('SELECT * FROM rooms WHERE room_code = ?')
        .bind(username)
        .first();

      if (!roomRow) {
        return json({ error: 'El usuario / Room no existe.' }, 401);
      }

      if (Number(roomRow.is_active) !== 1) {
        return json({ error: 'Este usuario ha sido dado de baja por el administrador.' }, 403);
      }

      const now = Date.now();
      if (now > Number(roomRow.account_expires_at)) {
        return json({ error: 'El periodo de vigencia de este usuario ha caducado. Contacta al administrador.' }, 403);
      }

      const passHash = await sha256(password);
      if (passHash !== roomRow.password_hash) {
        return json({ error: 'Contraseña incorrecta.' }, 401);
      }

      const reauthMs = Math.max(1, Number(roomRow.reauth_minutes || 10080)) * 60 * 1000;
      const sessionExp = Math.min(Number(roomRow.account_expires_at), now + reauthMs);

      const token = await signToken({
        role: 'room',
        room: roomRow.room_code,
        actor: operatorName,
        exp: sessionExp
      });

      await env.DB.prepare(
        'INSERT INTO audit_logs (room_code, actor, action, details, created_at) VALUES (?, ?, ?, ?, ?)'
      ).bind(roomRow.room_code, operatorName, 'INICIO DE SESIÓN', `Acceso al room ${roomRow.room_code}`, now).run();

      return json({
        ok: true,
        role: 'room',
        room: roomRow.room_code,
        actor: operatorName,
        token,
        sessionExpiresAt: sessionExp,
        accountExpiresAt: Number(roomRow.account_expires_at),
        reauthMinutes: Number(roomRow.reauth_minutes)
      });
    }

    if (path.startsWith('admin/')) {
      const auth = await verifyToken(request.headers.get('Authorization'));
      if (!auth || auth.role !== 'admin') {
        return json({ error: 'Sesión de administrador inválida o expirada.' }, 401);
      }

      if (path === 'admin/rooms' && request.method === 'GET') {
        const { results } = await env.DB.prepare(
          'SELECT room_code, account_expires_at, reauth_minutes, is_active, created_at, updated_at, exams_json, students_json, results_json FROM rooms ORDER BY created_at DESC'
        ).all();

        const list = (results || []).map(r => {
          let exC = 0, stC = 0, reC = 0;
          try { exC = JSON.parse(r.exams_json || '[]').length; } catch {}
          try { stC = JSON.parse(r.students_json || '[]').length; } catch {}
          try { reC = JSON.parse(r.results_json || '[]').length; } catch {}
          return {
            room_code: r.room_code,
            account_expires_at: Number(r.account_expires_at),
            reauth_minutes: Number(r.reauth_minutes),
            is_active: Number(r.is_active),
            created_at: Number(r.created_at),
            updated_at: Number(r.updated_at),
            counts: { exams: exC, students: stC, results: reC }
          };
        });
        return json({ ok: true, rooms: list });
      }

      if (path === 'admin/create-room' && request.method === 'POST') {
        const body = await request.json();
        const roomCode = String(body.room_code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
        const password = String(body.password || '').trim();
        const accountExpiresAt = Number(body.account_expires_at);
        const reauthMinutes = Math.max(1, Number(body.reauth_minutes || 10080));

        if (!roomCode || roomCode.length < 3) {
          return json({ error: 'El nombre del usuario/room debe tener al menos 3 caracteres.' }, 400);
        }
        if (!password || password.length < 4) {
          return json({ error: 'La contraseña debe tener al menos 4 caracteres.' }, 400);
        }
        if (!accountExpiresAt || accountExpiresAt <= Date.now()) {
          return json({ error: 'La fecha de caducidad debe ser posterior al momento actual.' }, 400);
        }

        const passHash = await sha256(password);
        const now = Date.now();

        const existing = await env.DB.prepare('SELECT room_code FROM rooms WHERE room_code = ?').bind(roomCode).first();
        if (existing) {
          await env.DB.prepare(
            'UPDATE rooms SET password_hash = ?, account_expires_at = ?, reauth_minutes = ?, is_active = 1, updated_at = ? WHERE room_code = ?'
          ).bind(passHash, accountExpiresAt, reauthMinutes, now, roomCode).run();
        } else {
          await env.DB.prepare(
            'INSERT INTO rooms (room_code, password_hash, account_expires_at, reauth_minutes, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)'
          ).bind(roomCode, passHash, accountExpiresAt, reauthMinutes, now, now).run();
        }

        return json({ ok: true });
      }

      if (path === 'admin/update-room' && request.method === 'POST') {
        const body = await request.json();
        const roomCode = String(body.room_code || '').trim().toUpperCase();
        const now = Date.now();

        if (body.action === 'toggle_active') {
          const newState = Number(body.is_active) === 1 ? 1 : 0;
          await env.DB.prepare('UPDATE rooms SET is_active = ?, updated_at = ? WHERE room_code = ?')
            .bind(newState, now, roomCode).run();
          return json({ ok: true });
        }

        if (body.action === 'extend') {
          const newExp = Number(body.account_expires_at);
          const newReauth = Math.max(1, Number(body.reauth_minutes || 10080));
          await env.DB.prepare('UPDATE rooms SET account_expires_at = ?, reauth_minutes = ?, is_active = 1, updated_at = ? WHERE room_code = ?')
            .bind(newExp, newReauth, now, roomCode).run();
          return json({ ok: true });
        }

        if (body.action === 'delete') {
          await env.DB.prepare('DELETE FROM rooms WHERE room_code = ?').bind(roomCode).run();
          await env.DB.prepare('DELETE FROM audit_logs WHERE room_code = ?').bind(roomCode).run();
          return json({ ok: true });
        }
      }
    }

    if (path === 'sync') {
      const auth = await verifyToken(request.headers.get('Authorization'));
      if (!auth || auth.role !== 'room') {
        return json({ error: 'SESSION_EXPIRED', message: 'Tu sesión expiró. Ingresa nuevamente tu contraseña.' }, 401);
      }

      const roomRow = await env.DB.prepare('SELECT * FROM rooms WHERE room_code = ?')
        .bind(auth.room)
        .first();

      if (!roomRow || Number(roomRow.is_active) !== 1) {
        return json({ error: 'ACCOUNT_DISABLED', message: 'Este usuario fue desactivado por el administrador.' }, 403);
      }
      if (Date.now() > Number(roomRow.account_expires_at)) {
        return json({ error: 'ACCOUNT_EXPIRED', message: 'El acceso de este usuario ha caducado.' }, 403);
      }

      const remoteExams = JSON.parse(roomRow.exams_json || '[]');
      const remoteStudents = JSON.parse(roomRow.students_json || '[]');
      const remoteResults = JSON.parse(roomRow.results_json || '[]');
      const remoteDeleted = JSON.parse(roomRow.deleted_json || '{"exams":{},"students":{},"results":{}}');

      if (request.method === 'GET') {
        const { results: logs } = await env.DB.prepare(
          'SELECT id, actor, action, details, created_at FROM audit_logs WHERE room_code = ? ORDER BY created_at DESC LIMIT 80'
        ).bind(auth.room).all();

        return json({
          ok: true,
          room: auth.room,
          sessionExpiresAt: auth.exp,
          accountExpiresAt: Number(roomRow.account_expires_at),
          exams: remoteExams,
          students: remoteStudents,
          results: remoteResults,
          deletedItems: remoteDeleted,
          logs: logs || []
        });
      }

      if (request.method === 'POST') {
        const body = await request.json();
        const actor = String(body.actor || auth.actor || 'Docente').slice(0, 50);
        const now = Date.now();

        const mergedDeleted = {
          exams: { ...(remoteDeleted.exams || {}), ...((body.deletedItems && body.deletedItems.exams) || {}) },
          students: { ...(remoteDeleted.students || {}), ...((body.deletedItems && body.deletedItems.students) || {}) },
          results: { ...(remoteDeleted.results || {}), ...((body.deletedItems && body.deletedItems.results) || {}) }
        };

        const mergedExams = mergeById(body.exams, remoteExams, mergedDeleted.exams);
        const mergedStudents = mergeById(body.students, remoteStudents, mergedDeleted.students);
        const mergedResults = mergeById(body.results, remoteResults, mergedDeleted.results);

        await env.DB.prepare(
          'UPDATE rooms SET exams_json = ?, students_json = ?, results_json = ?, deleted_json = ?, updated_at = ? WHERE room_code = ?'
        ).bind(
          JSON.stringify(mergedExams),
          JSON.stringify(mergedStudents),
          JSON.stringify(mergedResults),
          JSON.stringify(mergedDeleted),
          now,
          auth.room
        ).run();

        const pendingLogs = Array.isArray(body.auditEvents) ? body.auditEvents.slice(0, 20) : [];
        for (const ev of pendingLogs) {
          if (ev && ev.action && ev.details) {
            await env.DB.prepare(
              'INSERT INTO audit_logs (room_code, actor, action, details, created_at) VALUES (?, ?, ?, ?, ?)'
            ).bind(auth.room, actor, String(ev.action).slice(0, 60), String(ev.details).slice(0, 240), now).run();
          }
        }

        const { results: logs } = await env.DB.prepare(
          'SELECT id, actor, action, details, created_at FROM audit_logs WHERE room_code = ? ORDER BY created_at DESC LIMIT 80'
        ).bind(auth.room).all();

        return json({
          ok: true,
          room: auth.room,
          sessionExpiresAt: auth.exp,
          accountExpiresAt: Number(roomRow.account_expires_at),
          exams: mergedExams,
          students: mergedStudents,
          results: mergedResults,
          deletedItems: mergedDeleted,
          logs: logs || []
        });
      }
    }

    return json({ error: 'Ruta no encontrada' }, 404);
  } catch (err) {
    return json({ error: 'Error interno del servidor: ' + err.message }, 500);
  }
}
