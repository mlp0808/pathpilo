/**
 * Expected arrival clock per job, using the same model as the planner and the
 * job panel (app/utils/estimateJobArrival.ts): the employee's work-day start,
 * then the saved route order with its drive legs, adding each prior stop's
 * on-site time. Jobs that are not part of a saved route follow after the
 * routed ones, ordered by their agreed time.
 */
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

function clockToMinutes(v) {
  const m = String(v || '').match(/^(\d{1,2}):(\d{2})/);
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
}

function minutesToClock(total) {
  const wrapped = ((Math.round(total) % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
}

function toIdArray(raw) {
  if (Array.isArray(raw)) return raw.map(Number).filter(Number.isFinite);
  if (typeof raw === 'string') {
    return raw.replace(/[{}]/g, '').split(',').map((s) => Number(s.trim())).filter(Number.isFinite);
  }
  return [];
}

function toNumArray(raw) {
  if (Array.isArray(raw)) return raw.map((n) => (Number.isFinite(Number(n)) ? Number(n) : 0));
  if (typeof raw === 'string') {
    const inner = raw.replace(/[{}]/g, '').trim();
    return inner ? inner.split(',').map((s) => (Number.isFinite(Number(s)) ? Number(s) : 0)) : [];
  }
  return [];
}

function weekdayKey(ymd) {
  const js = new Date(`${ymd}T12:00:00Z`).getUTCDay();
  return DAYS[js === 0 ? 6 : js - 1];
}

/**
 * @returns {Promise<Map<number, { eta: string, leg: number, routed: boolean }>>} jobId → arrival clock, the drive minutes before it, and whether it sits in a saved route
 */
async function computeArrivalDetails(pool, companyId, from, to, { userIds = null } = {}) {
  const params = [companyId, from, to];
  let userFilter = '';
  if (Array.isArray(userIds) && userIds.length) {
    params.push(userIds);
    userFilter = `AND j.assigned_user_id = ANY($${params.length}::int[])`;
  }
  const jobsRes = await pool.query(
    `SELECT j.id, j.assigned_user_id AS user_id,
       to_char(NULLIF(TRIM(j.scheduled_date::text), '')::date, 'YYYY-MM-DD') AS d,
       to_char(j.scheduled_time_from, 'HH24:MI') AS time_from,
       COALESCE((SELECT SUM(COALESCE(js.custom_duration_minutes, s.duration_minutes, 0))
                 FROM job_services js LEFT JOIN services s ON s.id = js.service_id
                 WHERE js.job_id = j.id), 0)::int AS minutes
     FROM jobs j
     WHERE j.company_id = $1
       AND j.assigned_user_id IS NOT NULL
       AND NULLIF(TRIM(j.scheduled_date::text), '')::date BETWEEN $2::date AND $3::date
       AND lower(coalesce(j.status::text, '')) NOT IN ('cancelled', 'deleted')
       AND COALESCE(j.job_kind, 'standard') <> 'cancellation_fee'
       ${userFilter}`,
    params
  );
  const out = new Map();
  if (!jobsRes.rows.length) return out;

  const users = [...new Set(jobsRes.rows.map((r) => Number(r.user_id)))];
  const [routesRes, hoursRes, defaultRes] = await Promise.all([
    pool.query(
      `SELECT id, user_id, to_char(scheduled_date, 'YYYY-MM-DD') AS d, job_ids, leg_minutes
       FROM daily_routes
       WHERE company_id = $1 AND scheduled_date BETWEEN $2::date AND $3::date AND user_id = ANY($4::int[])
       ORDER BY id`,
      [companyId, from, to, users]
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT * FROM user_company_work_hours WHERE company_id = $1 AND user_id = ANY($2::int[])`,
      [companyId, users]
    ).catch(() => ({ rows: [] })),
    pool.query(`SELECT * FROM company_default_work_hours WHERE company_id = $1`, [companyId]).catch(() => ({ rows: [] })),
  ]);

  const hoursByUser = new Map(hoursRes.rows.map((r) => [Number(r.user_id), r]));
  const companyDefault = defaultRes.rows[0] || null;
  const dayStart = (userId, ymd) => {
    const key = `${weekdayKey(ymd)}_start`;
    const own = hoursByUser.get(userId)?.[key];
    const fallback = companyDefault?.[key];
    const v = own || fallback;
    return v ? String(v).slice(0, 5) : '08:00';
  };

  const groups = new Map();
  for (const j of jobsRes.rows) {
    const k = `${j.user_id}|${j.d}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(j);
  }
  const routesByGroup = new Map();
  for (const r of routesRes.rows) {
    const k = `${r.user_id}|${r.d}`;
    if (!routesByGroup.has(k)) routesByGroup.set(k, []);
    routesByGroup.get(k).push(r);
  }

  for (const [k, dayJobs] of groups) {
    const [userIdStr, ymd] = k.split('|');
    const byId = new Map(dayJobs.map((j) => [Number(j.id), j]));
    const order = [];
    const legs = [];
    const seen = new Set();
    for (const route of routesByGroup.get(k) || []) {
      const ids = toIdArray(route.job_ids);
      const legMins = toNumArray(route.leg_minutes);
      ids.forEach((id, i) => {
        if (!byId.has(id) || seen.has(id)) return;
        seen.add(id);
        order.push(id);
        legs.push(legMins[i] || 0);
      });
    }
    const loose = dayJobs
      .filter((j) => !seen.has(Number(j.id)))
      .sort((a, b) => (clockToMinutes(a.time_from) ?? 1e9) - (clockToMinutes(b.time_from) ?? 1e9) || a.id - b.id);
    for (const j of loose) {
      order.push(Number(j.id));
      legs.push(0);
    }

    let clock = clockToMinutes(dayStart(Number(userIdStr), ymd)) ?? 480;
    order.forEach((id, i) => {
      clock += legs[i];
      out.set(id, { eta: minutesToClock(clock), leg: Math.round(legs[i] || 0), routed: seen.has(id) });
      clock += Number(byId.get(id)?.minutes) || 0;
    });
  }
  return out;
}

/**
 * @returns {Promise<Map<number, string>>} jobId → 'HH:MM'
 */
async function computeArrivals(pool, companyId, from, to, opts = {}) {
  const details = await computeArrivalDetails(pool, companyId, from, to, opts);
  const out = new Map();
  details.forEach((d, id) => out.set(id, d.eta));
  return out;
}

module.exports = { computeArrivals, computeArrivalDetails };
