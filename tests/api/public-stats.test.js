/**
 * public-stats.test.js
 *
 * Unit tests for GET /api/public/stats (public-stats.mts): the public,
 * read-only, counts-only endpoint behind the signed-out homepage.
 *
 * Strategy: mock the database (sql tagged template), call the handler with a
 * constructed Request, and check the response holds counts only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// --- Mock database module before importing handler ---
vi.mock('../../netlify/functions/utils/database.ts', () => {
  const sql = vi.fn()
  return { sql, default: sql }
})

import handler from '../../netlify/functions/public-stats.mts'
import { sql } from '../../netlify/functions/utils/database.ts'

// Totals row as Neon returns it (numeric comes back as a string). Extra fields
// simulate a careless query change: the handler must never pass them through.
const TOTALS_ROW = {
  active_agents: 18,
  total_evaluations: 346,
  avg_score: '6.2',
  org_id: 'org-uuid-secret',
  name: 'Private Agent'
}

const DEPARTMENT_ROWS = [
  { department: 'development', agent_count: 5, avg_score: '6.2', persona: 'secret persona' },
  { department: 'marketing', agent_count: 5, avg_score: '6.0' },
  { department: 'operations', agent_count: 2, avg_score: '6.3' },
  { department: 'tools', agent_count: 2, avg_score: '6.3' },
  { department: 'trading', agent_count: 4, avg_score: '6.3' },
  // Custom department name: must not be exposed publicly
  { department: 'acme-secret-project', agent_count: 1, avg_score: '9.0' },
  // Agents without a department
  { department: null, agent_count: 3, avg_score: null }
]

const ALLOWED_TOP_LEVEL_KEYS = ['active_agents', 'avg_score', 'departments', 'total_evaluations']
const ALLOWED_DEPARTMENT_KEYS = ['agent_count', 'avg_score', 'department']

function getRequest(method = 'GET') {
  return new Request('http://localhost/api/public/stats', { method })
}

function mockHappyPath(totals = TOTALS_ROW, departments = DEPARTMENT_ROWS) {
  sql
    .mockResolvedValueOnce([totals])   // 1. totals
    .mockResolvedValueOnce(departments) // 2. per-department
}

describe('public-stats handler', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('GET without any auth', () => {
    it('returns 200 with numeric counts', async () => {
      mockHappyPath()

      const res = await handler(getRequest())
      expect(res.status).toBe(200)

      const body = await res.json()
      expect(body.active_agents).toBe(18)
      expect(body.total_evaluations).toBe(346)
      expect(body.avg_score).toBe(6.2)
    })

    it('returns only whitelisted count fields (no names, ids, personas, emails)', async () => {
      mockHappyPath()

      const body = await (await handler(getRequest())).json()

      expect(Object.keys(body).sort()).toEqual(ALLOWED_TOP_LEVEL_KEYS)
      for (const dept of body.departments) {
        expect(Object.keys(dept).sort()).toEqual(ALLOWED_DEPARTMENT_KEYS)
      }

      const raw = JSON.stringify(body)
      expect(raw).not.toContain('org-uuid-secret')
      expect(raw).not.toContain('Private Agent')
      expect(raw).not.toContain('secret persona')
      expect(raw).not.toMatch(/org_id|user_id|email|persona|"name"|"id"/)
    })

    it('only exposes the 5 standard departments', async () => {
      mockHappyPath()

      const body = await (await handler(getRequest())).json()
      const names = body.departments.map(d => d.department).sort()

      expect(names).toEqual(['development', 'marketing', 'operations', 'tools', 'trading'])
      expect(JSON.stringify(body)).not.toContain('acme-secret-project')

      const dev = body.departments.find(d => d.department === 'development')
      expect(dev).toEqual({ department: 'development', agent_count: 5, avg_score: 6.2 })
    })

    it('sets public cache headers so the CDN absorbs anonymous traffic', async () => {
      mockHappyPath()

      const res = await handler(getRequest())

      expect(res.headers.get('Cache-Control')).toBe('public, max-age=300')
      expect(res.headers.get('Netlify-CDN-Cache-Control')).toContain('s-maxage=300')
    })

    it('handles an empty showcase org (zero counts, null average)', async () => {
      mockHappyPath({ active_agents: 0, total_evaluations: 0, avg_score: null }, [])

      const body = await (await handler(getRequest())).json()

      expect(body).toEqual({ active_agents: 0, total_evaluations: 0, avg_score: null, departments: [] })
    })
  })

  describe('read-only queries', () => {
    it('runs exactly 2 SELECT queries and no writes', async () => {
      mockHappyPath()

      await handler(getRequest())

      expect(sql).toHaveBeenCalledTimes(2)
      for (const [strings] of sql.mock.calls) {
        const query = strings.join('?')
        expect(query.trim()).toMatch(/^SELECT/i)
        expect(query).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE)\b/i)
      }
    })

    it('scopes every query to the public showcase org', async () => {
      mockHappyPath()

      await handler(getRequest())

      for (const [strings, ...values] of sql.mock.calls) {
        expect(strings.join('?')).toMatch(/o\.slug = \?/)
        expect(values).toContain('dizid')
      }
    })
  })

  describe('other methods', () => {
    it('returns 204 for CORS preflight', async () => {
      const res = await handler(getRequest('OPTIONS'))
      expect(res.status).toBe(204)
      expect(sql).not.toHaveBeenCalled()
    })

    it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('rejects %s with 405 and never touches the DB', async (method) => {
      const res = await handler(getRequest(method))
      expect(res.status).toBe(405)
      expect(sql).not.toHaveBeenCalled()
    })
  })

  describe('database failure', () => {
    it('returns 500 with a generic message (no error details leaked)', async () => {
      sql.mockRejectedValue(new Error('connection to postgres://user:pass@host failed'))
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const res = await handler(getRequest())
      const body = await res.json()

      expect(res.status).toBe(500)
      expect(body).toEqual({ error: 'Failed to fetch stats' })
      expect(res.headers.get('Cache-Control')).toBeNull()

      consoleSpy.mockRestore()
    })
  })
})
