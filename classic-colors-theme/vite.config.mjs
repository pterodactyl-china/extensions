import { defineThemeConfig } from '@pterodactyl/sdk/vite';

// 纯 CSS 主题：只覆盖颜色令牌，没有 entry，构建不会写 dist/client.js。
export default defineThemeConfig({ stylesheet: 'src/theme.css' });
