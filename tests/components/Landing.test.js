/**
 * Landing.test.js
 *
 * Tests the homepage data loading:
 * - Signed out: uses the public counts-only endpoint and shows real numbers.
 * - Signed in: unchanged — uses the org-scoped leaderboard + agents endpoints.
 * - Public endpoint failure: the static page still renders.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ref } from 'vue'

// --- Mock Clerk auth state (toggled per test) ---
const mockIsSignedIn = ref(false)
vi.mock('@clerk/vue', () => ({
  useAuth: () => ({ isSignedIn: mockIsSignedIn })
}))

// --- Mock vue-router ---
vi.mock('vue-router', () => ({
  RouterLink: { template: '<a><slot /></a>' }
}))

// --- Mock API service ---
const mockGetPublicStats = vi.fn()
const mockGetAgents = vi.fn()
const mockGetLeaderboard = vi.fn()
vi.mock('@/services/api', () => ({
  getPublicStats: (...args) => mockGetPublicStats(...args),
  getAgents: (...args) => mockGetAgents(...args),
  getLeaderboard: (...args) => mockGetLeaderboard(...args)
}))

import Landing from '@/views/Landing.vue'

const PUBLIC_STATS = {
  active_agents: 18,
  total_evaluations: 346,
  avg_score: 6.2,
  departments: [
    { department: 'development', agent_count: 5, avg_score: 6.2 },
    { department: 'marketing', agent_count: 5, avg_score: 6.0 },
    { department: 'operations', agent_count: 2, avg_score: 6.3 },
    { department: 'tools', agent_count: 2, avg_score: 6.3 },
    { department: 'trading', agent_count: 4, avg_score: 6.3 }
  ]
}

// Department card text, e.g. "Development5 agents · 6.2"
function departmentCardText(wrapper, label) {
  const card = wrapper.find('[data-animate="depts"]').findAll('a')
    .find(a => a.text().startsWith(label))
  return card ? card.text().replace(/\s+/g, ' ') : ''
}

describe('Landing — homepage stats', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // happy-dom may lack IntersectionObserver; the page only needs a no-op
    if (!globalThis.IntersectionObserver) {
      globalThis.IntersectionObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    }
  })

  afterEach(() => {
    mockIsSignedIn.value = false
  })

  describe('signed out', () => {
    beforeEach(() => {
      mockIsSignedIn.value = false
      mockGetPublicStats.mockResolvedValue(PUBLIC_STATS)
    })

    it('loads the public stats endpoint and never the auth-only endpoints', async () => {
      mount(Landing)
      await flushPromises()

      expect(mockGetPublicStats).toHaveBeenCalledTimes(1)
      expect(mockGetAgents).not.toHaveBeenCalled()
      expect(mockGetLeaderboard).not.toHaveBeenCalled()
    })

    it('shows the real agent count, average score and evaluation count', async () => {
      const wrapper = mount(Landing)
      await flushPromises()

      // Counters animate up to their targets (~1.2s)
      await vi.waitFor(() => {
        const cards = wrapper.find('[data-animate="stats"]').findAll('.glass-card').map(c => c.text())
        expect(cards).toEqual(['18Active Agents', '6.2Avg Score', '346Evaluations'])
      }, { timeout: 3000, interval: 50 })
    })

    it('shows per-department counts and averages', async () => {
      const wrapper = mount(Landing)
      await flushPromises()

      expect(departmentCardText(wrapper, 'Development')).toContain('5 agents · 6.2')
      expect(departmentCardText(wrapper, 'Trading')).toContain('4 agents · 6.3')
      expect(departmentCardText(wrapper, 'Operations')).toContain('2 agents · 6.3')
    })

    it('still renders the static page when the public endpoint fails', async () => {
      mockGetPublicStats.mockRejectedValue(new Error('Failed to fetch stats'))
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const wrapper = mount(Landing)
      await flushPromises()

      expect(wrapper.text()).toContain('How It Works')
      expect(departmentCardText(wrapper, 'Development')).toContain('0 agents · --')
      expect(wrapper.find('[data-animate="stats"]').text()).toContain('--')

      consoleSpy.mockRestore()
    })
  })

  describe('signed in (unchanged behaviour)', () => {
    it('loads the org-scoped leaderboard and agents, not the public stats', async () => {
      mockIsSignedIn.value = true
      mockGetLeaderboard.mockResolvedValue({ rankings: [], department_averages: [] })
      mockGetAgents.mockResolvedValue({
        agents: [
          { id: 'a1', department: 'development', overall_score: '7.0', eval_count: 4 },
          { id: 'a2', department: 'development', overall_score: '5.0', eval_count: 2 }
        ],
        total: 2
      })

      const wrapper = mount(Landing)
      await flushPromises()

      expect(mockGetLeaderboard).toHaveBeenCalledTimes(1)
      expect(mockGetAgents).toHaveBeenCalledTimes(1)
      expect(mockGetPublicStats).not.toHaveBeenCalled()
      // Department count still comes from the org's own agent list
      expect(departmentCardText(wrapper, 'Development')).toContain('2 agents')
    })
  })
})
