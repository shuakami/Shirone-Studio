import { readFile } from 'node:fs/promises'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [{
    name: 'diagram-runtime',
    async generateBundle() {
      // A separate classic script works in an opaque-origin sandbox without CORS.
      const source = await readFile(new URL('./node_modules/mermaid/dist/mermaid.min.js', import.meta.url))
      this.emitFile({type: 'asset', fileName: 'mermaid.min.js', source})
    },
  }],
})
