import type { Config } from '@netlify/functions'
import { sql } from './utils/database.ts'
import { json, error, cors } from './utils/response.ts'

// GET /api/public/stats — public, read-only, counts-only stats for the
// signed-out homepage.
//
// Scope: the public showcase org (Dizid's own agent roster, which the landing
// page describes). Other organizations' data is never included, not even in
// the totals.
//
// The response is built from a fixed whitelist: counts and averages only.
// No agent names, ids, roles, personas, org ids, user ids or emails.

const SHOWCASE_ORG_SLUG = 'dizid'

// The department keys the landing page shows. Any other department name is
// dropped so custom (possibly private) department names never leak.
const PUBLIC_DEPARTMENTS = ['development', 'marketing', 'operations', 'tools', 'trading']

// Browser cache 5 min; Netlify CDN cache 5 min (+10 min stale while it
// refreshes). Anonymous traffic is served from the CDN, so the database sees
// at most a few queries per window no matter how many visitors arrive.
const CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=300',
  'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=300, stale-while-revalidate=600'
}

// Convert a Neon numeric (often returned as a string) to a number, or null
function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export default async function handler(req: Request) {
  if (req.method === 'OPTIONS') return cors()
  if (req.method !== 'GET' && req.method !== 'HEAD') return error('Method not allowed', 405)

  try {
    const [totalRows, departmentRows] = await Promise.all([
      // Totals over active agents (same definitions the signed-in homepage uses)
      sql`
        SELECT COUNT(*)::int AS active_agents,
               COALESCE(SUM(a.eval_count), 0)::int AS total_evaluations,
               ROUND(AVG(a.overall_score)::numeric, 1) AS avg_score
        FROM agents a
        JOIN organizations o ON o.id = a.org_id
        WHERE o.slug = ${SHOWCASE_ORG_SLUG}
          AND (a.status = 'active' OR a.status IS NULL)
      `,

      // Per-department agent count + average score
      sql`
        SELECT a.department,
               COUNT(*)::int AS agent_count,
               ROUND(AVG(a.overall_score)::numeric, 1) AS avg_score
        FROM agents a
        JOIN organizations o ON o.id = a.org_id
        WHERE o.slug = ${SHOWCASE_ORG_SLUG}
          AND (a.status = 'active' OR a.status IS NULL)
        GROUP BY a.department
      `
    ])

    const totals = totalRows[0] || {}

    // Whitelist every field explicitly — nothing from the DB rows passes through as-is
    const stats = {
      active_agents: toNumberOrNull(totals.active_agents) ?? 0,
      total_evaluations: toNumberOrNull(totals.total_evaluations) ?? 0,
      avg_score: toNumberOrNull(totals.avg_score),
      departments: departmentRows
        .filter((row) => PUBLIC_DEPARTMENTS.includes(row.department))
        .map((row) => ({
          department: row.department as string,
          agent_count: toNumberOrNull(row.agent_count) ?? 0,
          avg_score: toNumberOrNull(row.avg_score)
        }))
    }

    return json(stats, 200, CACHE_HEADERS)
  } catch (err) {
    console.error('public-stats error:', err)
    return error('Failed to fetch stats', 500)
  }
}

export const config: Config = {
  path: '/api/public/stats'
}
