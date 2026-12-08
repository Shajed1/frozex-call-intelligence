import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins:[react()],
  server:{
    port:5173,
    proxy:{
      '/api':'http://127.0.0.1:4310',
      '/health':'http://127.0.0.1:4310'
    }
  },
  build:{
    rollupOptions:{
      output:{
        manualChunks:(id)=>{
          if(id.includes('node_modules')){
            if(id.includes('react-dom')||id.includes('react-router')||id.includes('/react/')||id.includes('\\react\\')){
              return 'vendor-react';
            }
            if(id.includes('recharts')||id.includes('d3-')||id.includes('victory')||id.includes('decimal.js')){
              return 'vendor-charts';
            }
            if(id.includes('@tanstack')){
              return 'vendor-query';
            }
            if(id.includes('lucide-react')){
              return 'vendor-icons';
            }
          }
        }
      }
    }
  }
});
