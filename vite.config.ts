import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages はリポジトリ名のサブパスで配信されるため、相対パスで出力する
export default defineConfig({
  base: './',
  plugins: [react()],
});
