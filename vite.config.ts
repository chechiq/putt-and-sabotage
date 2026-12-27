import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  // The compat package embeds a base64 copy of the binary. Let its own
  // initializer stream the same bytes from a hashed, relative asset in builds.
  plugins: [{
    name: 'stream-rapier',
    apply: 'build',
    transform(code, id) {
      if (!id.endsWith('/rapier3d-compat/dist/rapier.mjs')) return;
      const inline = /\w+\.toByteArray\("(AGFzbQ[A-Za-z0-9+/=]+)"\)\.buffer/;
      const bytes = inline.exec(code)?.[1];
      if (!bytes) return;
      const ref = this.emitFile({ type:'asset', name:'rapier.wasm', source:Buffer.from(bytes,'base64') });
      return code.replace(inline, 'import.meta.ROLLUP_FILE_URL_' + ref);
    },
  }],
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  server: { watch: { ignored: ['**/.claude/**'] } },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '.claude/**'],
    testTimeout: 20000,
  },
});
