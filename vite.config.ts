import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Same-origin API in dev, like in production (Express serves both there)
    proxy: { '/api': 'http://localhost:3001' },
  },
})
