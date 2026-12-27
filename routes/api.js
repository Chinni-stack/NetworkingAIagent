const router = require('express').Router();
const db = require('../db');
const { classify } = require('../lib/classify');

// Wrap async handlers and convert errors into JSON.
// In production you may prefer to hide e.message from clients.
const h = (f) => (q, s) =>
  f(q, s).catch((e) => {
    console.error(e);
    s.status(500).json({ error: e.message });
  });

// Whitelisted ORDER BY fragments (never interpolate user input directly).
const SORT = {
  yoe: 'yoe DESC',
  name: 'name ASC',
  company: 'company ASC, name ASC',
  recent: 'connected_on DESC NULLS LAST',
};

const COLS =
  'id,name,url,email,company,position,connected_on,yoe::float yoe,yoe_source,band,domain,is_ai,is_product,starred';

// Build a WHERE clause + params array from query filters.
// Uses `?` placeholders internally and rewrites them to $1, $2, ... .
function where(q) {
  const w = [];
  const p = [];
  const add = (sql, v) => {
    p.push(v);
    w.push(sql.replace('?', () => '$' + p.length));
  };

  if (q.ai === '1') w.push('is_ai');
  if (q.product === '1') w.push('is_product');
  if (q.starred === '1') w.push('starred');
  if (q.has_email === '1') w.push("email<>''");

  if (q.band) add('band = ?', q.band);
  if (q.domain) add('domain = ?', q.domain);
  if (q.company) add('company = ?', q.company);

  if (q.bands) {
    const bands = String(q.bands)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (bands.length) add('band = ANY(?)', bands);
  }

  if (+q.since) add('connected_on >= ?::date', `${+q.since}-01-01`);
  if (+q.yoe_min) add('yoe >= ?', +q.yoe_min);

  if (q.q) {
    p.push('%' + q.q + '%');
    w.push(
      `(name ILIKE $${p.length} OR company ILIKE $${p.length} OR position ILIKE $${p.length})`
    );
  }

  return { sql: 'WHERE ' + (w.join(' AND ') || 'TRUE'), p };
}

// ---------- Import ----------
router.post(
  '/import',
  h(async (q, s) => {
    const rows = (Array.isArray(q.body.rows) ? q.body.rows : [])
      .map(classify)
      .filter((x) => x.name);

    if (!rows.length) {
      return s
        .status(400)
        .json({ error: 'No valid rows found. Is this the LinkedIn Connections.csv?' });
    }

    const k = (f) => rows.map(f);
    const c = await db.connect();

    try {
      await c.query('BEGIN');
      // We will TRUNCATE, which requires ACCESS EXCLUSIVE. Take it up front so
      // concurrent SELECTs block immediately instead of mid-transaction.
      await c.query('LOCK TABLE connections IN ACCESS EXCLUSIVE MODE');

      // Snapshot current rows keyed by URL before replacing them.
      // Prefer rows that already have company/position filled in.
      await c.query(
        `CREATE TEMP TABLE old_rows ON COMMIT DROP AS
         SELECT DISTINCT ON (url) *
         FROM connections
         WHERE url <> ''
         ORDER BY url, (company <> '' OR position <> '') DESC`
      );

      await c.query('TRUNCATE connections RESTART IDENTITY');

      await c.query(
        `INSERT INTO connections
           (name, url, email, company, position, connected_on,
            yoe, yoe_source, band, domain, is_ai, is_product)
         SELECT * FROM unnest(
           $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::date[],
           $7::numeric[], $8::text[], $9::text[], $10::text[], $11::bool[], $12::bool[]
         )`,
        [
          k((x) => x.name),
          k((x) => x.url),
          k((x) => x.email),
          k((x) => x.company),
          k((x) => x.position),
          k((x) => x.on),
          k((x) => x.yoe),
          k((x) => x.src),
          k((x) => x.band),
          k((x) => x.domain),
          k((x) => x.ai),
          k((x) => x.prod),
        ]
      );

      // Restore enrichment fields when the new CSV has no company/position.
      await c.query(
        `UPDATE connections n
         SET company = o.company,
             position = o.position,
             yoe = o.yoe,
             yoe_source = o.yoe_source,
             band = o.band,
             domain = o.domain,
             is_ai = o.is_ai,
             is_product = o.is_product
         FROM old_rows o
         WHERE n.url = o.url
           AND COALESCE(n.company, '') = ''
           AND COALESCE(n.position, '') = ''`
      );

      // Always preserve email (if missing in new file) and starred flag.
      await c.query(
        `UPDATE connections n
         SET email = COALESCE(NULLIF(n.email, ''), o.email, ''),
             starred = COALESCE(o.starred, false)
         FROM old_rows o
         WHERE n.url = o.url`
      );

      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }

    s.json({ imported: rows.length });
  })
);

// ---------- Meta ----------
router.get('/health', (q, s) => s.json({ ok: true }));

router.get(
  '/meta',
  h(async (q, s) => {
    const { rows } = await db.query(
      'SELECT DISTINCT domain FROM connections ORDER BY 1'
    );
    s.json({ domains: rows.map((o) => o.domain) });
  })
);

// ---------- Stats ----------
router.get(
  '/stats',
  h(async (q, s) => {
    const w = where(q.query);
    const run = (sql) => db.query(sql, w.p).then((r) => r.rows);

    const [kpi, bands, domains, years] = await Promise.all([
      run(
        `SELECT count(*)::int total,
                count(*) FILTER (WHERE is_ai)::int ai,
                count(*) FILTER (WHERE band = '10+')::int senior,
                count(*) FILTER (WHERE is_product)::int product,
                count(DISTINCT NULLIF(company, ''))::int companies,
                coalesce(round(avg(yoe), 1), 0)::float avg_yoe
         FROM connections ${w.sql}`
      ),
      run(
        `SELECT band, count(*)::int n
         FROM connections ${w.sql}
         GROUP BY band`
      ),
      run(
        `SELECT domain, count(*)::int n
         FROM connections ${w.sql}
         GROUP BY domain
         ORDER BY n DESC`
      ),
      run(
        `SELECT EXTRACT(year FROM connected_on)::int y, count(*)::int n
         FROM connections ${w.sql}
           AND connected_on IS NOT NULL
         GROUP BY y
         ORDER BY y`
      ),
    ]);

    s.json({ kpi: kpi[0], bands, domains, years });
  })
);

// ---------- Companies ----------
router.get(
  '/companies',
  h(async (q, s) => {
    const w = where(q.query);
    const lim = Math.min(parseInt(q.query.limit) || 60, 200);
    const f = (b) => `count(*) FILTER (WHERE band = '${b}')::int`;

    const { rows } = await db.query(
      `SELECT company,
              count(*)::int n,
              ${f('10+')} b10,
              ${f('8-10')} b8,
              ${f('6-8')} b6,
              ${f('5-6')} b5,
              ${f('<5')} b0,
              count(*) FILTER (WHERE is_ai)::int ai,
              bool_or(is_product) product,
              round(avg(yoe), 1)::float avg_yoe,
              mode() WITHIN GROUP (ORDER BY domain) domain
       FROM connections ${w.sql}
         AND company <> ''
       GROUP BY company
       ORDER BY n DESC, company
       LIMIT ${lim}`,
      w.p
    );

    s.json(rows);
  })
);

// ---------- People ----------
router.get(
  '/people',
  h(async (q, s) => {
    const w = where(q.query);
    const lim = Math.min(parseInt(q.query.limit) || 24, 100);
    const page = Math.max(parseInt(q.query.page) || 1, 1);
    const order = SORT[q.query.sort] || SORT.yoe;

    const [rows, tot] = await Promise.all([
      db.query(
        `SELECT ${COLS}
         FROM connections ${w.sql}
         ORDER BY ${order}, id
         LIMIT ${lim} OFFSET ${(page - 1) * lim}`,
        w.p
      ),
      db.query(
        `SELECT count(*)::int n FROM connections ${w.sql}`,
        w.p
      ),
    ]);

    s.json({
      rows: rows.rows,
      total: tot.rows[0].n,
      pages: Math.max(Math.ceil(tot.rows[0].n / lim), 1),
    });
  })
);

// ---------- Best profiles ----------
// Score = seniority + AI + product company + reachable email
//         + keyword fit with target role + target-company match.
router.get(
  '/best',
  h(async (q, s) => {
    const w = where(q.query);
    const p = w.p;
    const Q = q.query;

    const kw = String(Q.role || '')
      .toLowerCase()
      .split(/[^a-z0-9+#.]+/)
      .filter((x) => x.length > 2)
      .slice(0, 6);

    const fit = kw
      .map((k) => {
        p.push('%' + k + '%');
        return `+CASE WHEN position ILIKE $${p.length} THEN 12
                     WHEN company ILIKE $${p.length} THEN 6
                     ELSE 0 END`;
      })
      .join('');

    let tc = '';
    if (Q.target) {
      p.push('%' + String(Q.target).slice(0, 80) + '%');
      tc = `+CASE WHEN company ILIKE $${p.length} THEN 35 ELSE 0 END`;
    }

    const score = `(CASE band
                      WHEN '10+'  THEN 40
                      WHEN '8-10' THEN 32
                      WHEN '6-8'  THEN 24
                      WHEN '5-6'  THEN 16
                      ELSE 8
                    END
                    + CASE WHEN is_ai THEN 12 ELSE 0 END
                    + CASE WHEN is_product THEN 8 ELSE 0 END
                    + CASE WHEN email <> '' THEN 4 ELSE 0 END
                    ${fit} ${tc})::int`;

    const limit = Math.min(parseInt(Q.limit) || 12, 30);

    const { rows } = await db.query(
      `SELECT ${COLS}, ${score} score
       FROM connections ${w.sql}
       ORDER BY score DESC, yoe DESC, id
       LIMIT ${limit}`,
      p
    );

    s.json(rows);
  })
);

// ---------- Star toggle ----------
router.post(
  '/people/:id/star',
  h(async (q, s) => {
    const id = Number(q.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return s.status(400).json({ error: 'Invalid id.' });
    }

    const { rows } = await db.query(
      'UPDATE connections SET starred = NOT starred WHERE id = $1 RETURNING starred',
      [id]
    );

    rows.length ? s.json(rows[0]) : s.status(404).json({ error: 'Not found' });
  })
);

// ---------- Export CSV ----------
router.get(
  '/export.csv',
  h(async (q, s) => {
    const w = where(q.query);
    const cols = [
      'name',
      'url',
      'email',
      'company',
      'position',
      'band',
      'domain',
      'yoe',
      'is_product',
      'is_ai',
    ];

    // Prevent CSV formula injection.
    const esc = (v) => {
      v = String(v ?? '');
      if (/^[=+\-@]/.test(v)) v = "'" + v;
      return `"${v.replace(/"/g, '""')}"`;
    };

    const { rows } = await db.query(
      `SELECT ${cols.join(',')}
       FROM connections ${w.sql}
       ORDER BY yoe DESC, name`,
      w.p
    );

    const body = [cols.join(',')]
      .concat(rows.map((x) => cols.map((c) => esc(x[c])).join(',')))
      .join('\n');

    s.set({
      'Content-Type': 'text/csv',
      'Content-Disposition': 'attachment; filename="network-export.csv"',
    }).send(body);
  })
);

module.exports = router;