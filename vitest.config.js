import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'happy-dom',
    include: ['tests/**/*.test.js'],
    coverage: {
      include: ['src/services/**', 'src/components/ui/**']
    }
  },
  resolve: {
    alias: {
      // Resolve relative to this config so tests work wherever the repo lives
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  }
})
