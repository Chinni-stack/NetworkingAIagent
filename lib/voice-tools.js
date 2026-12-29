// lib/voice-tools.js
const db = require('../db');

/**
 * Tool declarations for Gemini Live.
 * Each tool maps to a real action in the NetworkingAI app.
 */
const TOOL_DECLARATIONS = [
  {
    name: 'search_people',
    description:
      'Search the user\'s professional network by name, company, or job title. Returns people with their ID, name, company, position, experience band, and shortlist status.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Name, company, or role keyword to search for.' },
        limit: { type: 'INTEGER', description: 'Maximum number of results to return. Default 5, max 20.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'shortlist_person',
    description:
      'Add or remove a person from the user\'s shortlist. Use when the user says shortlist, star, save, or remove from shortlist.',
    parameters: {
      type: 'OBJECT',
      properties: {
        person_id: { type: 'INTEGER', description: 'The numeric ID of the person.' },
        starred: { type: 'BOOLEAN', description: 'True to add to shortlist, false to remove. Default true.' },
      },
      required: ['person_id'],
    },
  },
  {
    name: 'get_shortlist',
    description: 'Get the current list of shortlisted people.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'generate_drafts',
    description:
      'Generate referral message drafts for one or more shortlisted people. The drafts are sent to the Referral dashboard automatically.',
    parameters: {
      type: 'OBJECT',
      properties: {
        person_ids: {
          type: 'ARRAY',
          items: { type: 'INTEGER' },
          description: 'IDs of the people to generate drafts for.',
        },
        tone: {
          type: 'STRING',
          enum: ['friendly', 'formal', 'direct'],
          description: 'Message tone. Default friendly.',
        },
        mode: {
          type: 'STRING',
          enum: ['referral', 'roadmap', 'guidance', 'demo'],
          description: 'Prompt mode. Default referral.',
        },
      },
      required: ['person_ids'],
    },
  },
  {
    name: 'send_messages',
    description:
      'Send the generated drafts to the selected people via LinkedIn. Only works if LinkedIn sending is configured on the server.',
    parameters: {
      type: 'OBJECT',
      properties: {
        person_ids: {
          type: 'ARRAY',
          items: { type: 'INTEGER' },
          description: 'IDs of the people to send messages to.',
        },
      },
      required: ['person_ids'],
    },
  },
  {
    name: 'navigate',
    description:
      'Navigate to a page in the application. Use when the user says go to dashboard, open people, show referrals, etc.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'Route hash. Examples: "#/" (dashboard), "#/people", "#/referral", "#/companies", "#/shortlist", "#/assistant".',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'get_stats',
    description:
      'Get network statistics: total connections, AI professionals, senior people, product companies, average experience.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'list_companies',
    description: 'List companies in the network, optionally filtered by name.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Company name search. Optional.' },
        limit: { type: 'INTEGER', description: 'Max results. Default 10.' },
      },
    },
  },
  {
    name: 'get_followups_due',
    description: 'Get follow-ups due today or overdue.',
    parameters: {
      type: 'OBJECT',
      properties: {
        date: { type: 'STRING', description: 'YYYY-MM-DD. Default today.' },
      },
    },
  },
];

/**
 * Execute a tool call against the existing app logic.
 * @param {string} name - tool name
 * @param {object} args - arguments from Gemini
 * @param {object} ctx - { userId, cookie, ws } context
 * @returns {Promise<object>} - JSON-serializable result
 */
async function executeTool(name, args, ctx = {}) {
  const a = args || {};
  const userId = ctx.userId;
  const cookie = ctx.cookie || '';
  const ws = ctx.ws;

  switch (name) {
    /* ------------------------------------------------------------
       1. Search people
       ------------------------------------------------------------ */
    case 'search_people': {
      const limit = Math.min(Number(a.limit) || 5, 20);
      const q = `%${a.query || ''}%`;
      const { rows } = await db.query(
        `SELECT id, name, company, position, band, starred, url, is_ai, is_product
         FROM connections
         WHERE (name ILIKE $1 OR company ILIKE $1 OR position ILIKE $1)
         ORDER BY yoe DESC NULLS LAST
         LIMIT $2`,
        [q, limit]
      );
      return { count: rows.length, people: rows };
    }

    /* ------------------------------------------------------------
       2. Shortlist a person
       ------------------------------------------------------------ */
    case 'shortlist_person': {
      const starred = a.starred !== false;
      const { rows } = await db.query(
        'UPDATE connections SET starred = $1 WHERE id = $2 RETURNING id, name, company, starred',
        [starred, a.person_id]
      );
      if (!rows[0]) return { error: 'Person not found.' };
      return { person: rows[0], action: starred ? 'shortlisted' : 'removed' };
    }

    /* ------------------------------------------------------------
       3. Get shortlist
       ------------------------------------------------------------ */
    case 'get_shortlist': {
      const { rows } = await db.query(
        'SELECT id, name, company, position, band, url FROM connections WHERE starred = true ORDER BY name'
      );
      return { count: rows.length, people: rows };
    }

    /* ------------------------------------------------------------
       4. Generate drafts via internal API
       ------------------------------------------------------------ */
    case 'generate_drafts': {
      const ids = a.person_ids || [];
      if (!ids.length) return { error: 'No people selected.' };

      const base = process.env.BASE_URL || 'http://localhost:3000';
      const res = await fetch(`${base}/api/messages/draft`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cookie': cookie,
        },
        body: JSON.stringify({
          ids,
          tone: a.tone || 'friendly',
          mode: a.mode || 'referral',
        }),
      });

      if (!res.ok) {
        const err = await res.text().catch(() => '');
        return { error: `Draft generation failed (${res.status}): ${err}` };
      }

      const data = await res.json();
      const drafts = data.drafts || [];

      /* Send drafts to the frontend so they appear in the Referral dashboard */
      if (ws && drafts.length) {
        safeSend(ws, {
          type: 'draft',
          drafts: drafts.map(d => ({
            id: d.id,
            name: d.name,
            message: d.message,
          })),
        });
      }

      return {
        status: 'drafted',
        count: drafts.length,
        message: `${drafts.length} draft${drafts.length === 1 ? '' : 's'} ready in the Referral dashboard.`,
      };
    }

    /* ------------------------------------------------------------
       5. Send messages via internal API
       ------------------------------------------------------------ */
    case 'send_messages': {
      const ids = a.person_ids || [];
      if (!ids.length) return { error: 'No people selected.' };

      const base = process.env.BASE_URL || 'http://localhost:3000';
      let sent = 0;
      let failed = 0;
      const errors = [];

      for (const id of ids) {
        try {
          const res = await fetch(`${base}/api/messages/linkedin/send`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Cookie': cookie,
            },
            body: JSON.stringify({ personId: id }),
          });

          if (res.ok) {
            sent++;
          } else {
            failed++;
            const txt = await res.text().catch(() => '');
            errors.push(`ID ${id}: ${txt}`);
          }
        } catch (e) {
          failed++;
          errors.push(`ID ${id}: ${e.message}`);
        }
      }

      return {
        status: sent > 0 ? 'sent' : 'failed',
        sent,
        failed,
        errors: errors.length ? errors : undefined,
        message: sent > 0
          ? `Sent ${sent} message${sent === 1 ? '' : 's'} via LinkedIn.`
          : 'Could not send messages. Check LinkedIn configuration.',
      };
    }

    /* ------------------------------------------------------------
       6. Navigate
       ------------------------------------------------------------ */
    case 'navigate': {
      const path = a.path || '#/';
      if (ws) {
        safeSend(ws, { type: 'navigate', path });
      }
      return { status: 'navigating', path };
    }

    /* ------------------------------------------------------------
       7. Dashboard stats
       ------------------------------------------------------------ */
    case 'get_stats': {
      const { rows } = await db.query(`
        SELECT count(*)::int total,
               count(*) FILTER (WHERE is_ai)::int ai,
               count(*) FILTER (WHERE band = '10+')::int senior,
               count(*) FILTER (WHERE is_product)::int product,
               count(DISTINCT NULLIF(company,''))::int companies,
               coalesce(round(avg(yoe),1),0)::float avg_yoe
        FROM connections
      `);
      return { kpi: rows[0] };
    }

    /* ------------------------------------------------------------
       8. List companies
       ------------------------------------------------------------ */
    case 'list_companies': {
      const limit = Math.min(Number(a.limit) || 10, 50);
      const params = [];
      const where = [];
      if (a.query) {
        params.push(`%${a.query}%`);
        where.push(`company ILIKE $${params.length}`);
      }
      const sql = `
        SELECT company, count(*)::int n,
               count(*) FILTER (WHERE is_ai)::int ai,
               round(avg(yoe),1)::float avg_yoe
        FROM connections
        ${where.length ? 'WHERE ' + where.join(' AND ') + ' AND company <> \'\'' : 'WHERE company <> \'\''}
        GROUP BY company
        ORDER BY n DESC
        LIMIT $${params.length + 1}
      `;
      params.push(limit);
      const { rows } = await db.query(sql, params);
      return { count: rows.length, companies: rows };
    }

    /* ------------------------------------------------------------
       9. Follow-ups due
       ------------------------------------------------------------ */
    case 'get_followups_due': {
      /* If you have a follow-ups table, query it here.
         For now, return an empty list. */
      return { date: a.date || new Date().toISOString().slice(0, 10), followups: [] };
    }

    default:
      return { error: `Unknown tool: ${name}` };
  }
}

function safeSend(ws, obj) {
  try {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
  } catch { /* ignore */ }
}

module.exports = { TOOL_DECLARATIONS, executeTool };