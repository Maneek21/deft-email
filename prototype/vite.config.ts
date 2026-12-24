import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({ base: './', plugins: [react()], build: { target: 'es2022', assetsInlineLimit: 10_000_000, cssCodeSplit: false, modulePreload: false } });
