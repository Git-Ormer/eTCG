# 卡牌工坊 · Card Studio

把图片变成可以翻、可以抽、可以成套收藏的**电子卡牌**。纯前端、无后端、可离线、能加到 iPhone 主屏幕。

![卡库](docs/01-library.png)

## 功能

### 1. 3D 卡牌 + 卡背切换
- 一张卡 = 正面图 + 背面图，用 CSS 3D 拼成可翻转的卡牌
- 拖动旋转，松手自动吸附正面/背面；也支持按钮和方向键
- 卡背可全局切换，也能给单张卡单独指定；没有卡背图时自动生成默认纹样

![3D](docs/03-viewer3d.png)

### 2. 随机抽卡
- 一次一抽 / 五连 / 十连，带入场动画，结果点开即看 2D / 3D

### 3. 套牌与书架
- Apple Books 式封面书架，套牌封面是叠卡效果
- 新建套牌时**点击或拖框多选**（按住左键拖出一个选框，框到的卡自动选中）

![拖框选卡](docs/08-marquee.png)

### 4. 备份与分享
- **导出备份**：把全部卡牌、卡背、套牌打包成一个 `.zip`（内含 `manifest.json` + 原图）
- **导入备份**：换设备恢复，或导入别人分享的包（同 id 自动跳过，不会重复）
- **分享套牌**：只导出某一套牌及其卡图，发给别人导入即可

![设置](docs/10-settings.png)

### 5. 作为 PWA 安装
- 有 `manifest` + Service Worker：**可添加到主屏幕、全屏运行、断网可用**
- iOS：Safari 打开 → 分享 → 「添加到主屏幕」
- Android/桌面 Chrome：地址栏右侧「安装」图标

## 快速开始

**Windows**：双击 `start.bat`，浏览器会自动打开 http://127.0.0.1:8123/

**命令行**：

```bash
cd ecards
python -m http.server 8123     # 或任意静态服务器
# 打开 http://127.0.0.1:8123/
```

> 不要直接双击 `index.html`：`file://` 下 Service Worker 和部分存储行为不一致。
> 本地起的 `127.0.0.1:8123` 只在这次运行期间有效，关掉窗口就没了。

首次进入是空库，点「载入示例」会装入 `demo/` 里的 6 张卡 + 1 张卡背。

## 部署到 GitHub（不需要装 Git）

1. 打开 https://github.com/new ，新建一个空仓库（不要勾选 README / .gitignore）
2. 进入仓库页面 →「Add file」→「Upload files」
3. 把 `ecards/` 里的**这些**拖进去：
   `app.js` `db.js` `backup.js` `index.html` `styles.css` `sw.js` `manifest.webmanifest`
   `icons/` `demo/` `docs/` `tools/` `start.bat` `LICENSE` `README.md`
   （`.chrome` 之类本地缓存目录不用传）
4. 底部点「Commit changes」
5. 仓库 Settings → Pages → Source 选 `Deploy from a branch` → 分支 `main`、目录 `/ (root)` → Save
6. 等 1 分钟，访问 `https://<用户名>.github.io/<仓库名>/`

所有资源都用相对路径，仓库名带子路径也能正常工作。HTTPS 下 Service Worker 生效，可以直接「添加到主屏幕」。

**用 Git 的话**（装了 Git 之后）：

```bash
cd ecards
git init -b main
git add .
git commit -m "feat: card studio"
git remote add origin https://github.com/<用户名>/<仓库名>.git
git push -u origin main
```

> `demo/` 里是示例卡图，不想公开可以删掉整个文件夹，App 依然能用（只是「载入示例」会失效）。

## 分享卡牌给别人

1. 打开套牌 → 「分享这套牌」→ 得到一个 `deck-xxx.zip`
2. 对方打开自己的卡牌工坊 → 设置 → 「导入备份 / 分享包」→ 选中这个 zip
3. 对方的卡库里就多出这套牌（已有的卡不会重复导入）

## 数据与备份格式

数据存在浏览器的 IndexedDB（每个浏览器/每台设备各存各的，不上传任何服务器）：

| store | 字段 |
|---|---|
| `cards` | `{id, title, front: Blob, thumb: Blob, back: Blob\|null, createdAt}` |
| `backs` | `{id, name, blob, createdAt}` |
| `decks` | `{id, name, cardIds: string[], createdAt}` |
| `settings` | `{key, value}`（当前卡背等） |

备份 zip 结构：

```
manifest.json            # 卡牌/卡背/套牌的索引，图片用相对路径引用
images/card-<id>.png     # 卡面原图
images/back-<id>.png     # 卡背原图
```

zip 用浏览器原生的 `CompressionStream` / `DecompressionStream` 读写，**不依赖任何第三方库**。

## 技术说明

- 无框架：原生 HTML/CSS/JS，`index.html` / `styles.css` / `app.js` / `db.js` / `backup.js`
- **缩略图**：导入时生成 360px 宽的 WebP 缩略图存进库，列表/抽卡/套牌只用缩略图，查看大图时才用原图；老数据首次打开会在后台逐张补生成
- 图片以 Blob 存库，展示时 `URL.createObjectURL`，避免 base64 膨胀
- 3D：`perspective` + `transform-style: preserve-3d` + `backface-visibility: hidden`
- 卡面比例：`styles.css` 里的 `--card-ratio`（默认 `1000/1540`）
- Service Worker：应用外壳缓存优先 + 后台更新；改文件后把 `sw.js` 里的 `VERSION` 加一

## 性能

80 张卡（每张 ~1MB 原图）在同一台机器上的实测，指标是「重渲染列表 + 首屏 12 张封面解码完成」：

| 封面来源 | 耗时 |
|---|---|
| 原图 | 89 ms |
| 缩略图 | **7 ms** |

首屏列表耗时下降约 **92%**；80 张缩略图补生成一次约 3.5 秒，之后常驻库中。

**虚拟滚动**：卡库只渲染视口附近的行，300 张卡时 DOM 里始终只有 ~40 个卡片节点（滚动时动态换行）。

```bash
node tools/bench.mjs 80     # 复现上面的测试（需要先起 CDP Chrome）
```

## 开发

```bash
python -m http.server 8123            # 静态服务
chrome --headless=new --remote-debugging-port=9333 --user-data-dir=.chrome-cdp
node tools/shoot.mjs                  # 自动截图到 shots/
node tools/test.mjs                   # 功能自测：拖框选卡 / 备份回环 / PWA
node tools/bench.mjs 80               # 缩略图性能基准
python tools/make_icons.py            # 重新生成图标
```

## 已知限制 / Roadmap

- 3D 目前是「两张图拼成的薄片」，没有厚度和边缘材质
- 卡名、顺序不可编辑
- 套牌详情里的卡片列表还没有虚拟滚动（套牌一般不大）
- 计划：卡牌厚度、按套牌抽卡入口、导入导出进度条

## License

MIT
