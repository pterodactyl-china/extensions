# 我的世界主题

按 [minecraft.net](https://www.minecraft.net/zh-hans) 官网的视觉重绘的 Pterodactyl 2.0 主题：
off-black 底（`#171615`）、深灰面板（`#262423`）、亮绿强调（`#86d562`）、
绿色 3D 方块按钮、2px 深色描边、全直角，全站所有文字使用 Minecraft 风格像素字体。

主题只提供深色配色，因为官网的页面底色就是 `#171615`。

## 特点

| | |
| --- | --- |
| 按钮 | 官网那颗绿色方块：`#3c8527` 填充、2px 黑描边、顶部亮 / 底部暗的 5px 内斜面，按下时整体下沉 2px |
| 字体 | 全站统一像素字：拉丁与数字用 Monocraft（Minecraft 字形），中文用 Ark Pixel 像素字补齐 |
| 面板 | 直角、1px 描边、无模糊的硬投影；弹窗 2px 黑边 + 8px 硬投影 |
| 强调 | 导航选中项、链接、滚动条滑块都用官网的亮绿 `#86d562` |
| 表格 | 小号像素字表头、斑马纹、等宽数字 |
| 代码 | 终端黑底 + 浅绿字 |

## 安装

从[最新版本](https://github.com/pterodactyl-china/extensions/releases/latest)下载 `minecraft-theme.zip`：

```sh
php artisan p:extension:install /path/to/minecraft-theme.zip --enable
php artisan p:theme:activate minecraft-theme
```

恢复默认外观：

```sh
php artisan p:theme:reset
```

## 设置

管理 > 主题 > 我的世界。

| 设置项 | 默认值 | 说明 |
| --- | --- | --- |
| 强调色 | 草绿 `#3c8527` | 按钮、选中项、进度条的颜色；按钮的斜面会由它自动派生 |
| 紧凑间距 | 关闭 | 把页面间距压到约 88% |

## 字体

主题打包了两款 SIL OFL 1.1 字体，面板里的所有文字——导航、标题、正文、按钮、
表单、表格、代码和终端——都统一使用像素字栈：

- [Monocraft](https://github.com/IdreesInc/Monocraft)：按 Minecraft 字形重绘，负责拉丁、数字与符号；
- [Ark Pixel](https://github.com/TakWolf/ark-pixel-font)：中文像素字（12px 等宽简中），补齐 Monocraft 没有的中文字形。

两款字体的许可证全文见 [LICENSE.md](LICENSE.md)。

## 开发

```sh
npm install
npm run build        # 产出 dist/theme.css 与 dist/theme.json
npm run dev          # 监听构建，配合 p:extension:dev . --watch
```

`src/theme.css` 是纯 CSS（没有 Tailwind 指令，也没有 `@import`），构建会原样输出，
`fonts/` 下的字体会被复制到 `dist/` 并被 `theme.css` 引用。

```sh
php ../../artisan p:extension:dev . --enable
php ../../artisan p:theme:activate minecraft-theme
```
