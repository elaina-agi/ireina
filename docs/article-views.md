# 在文章标题下显示浏览量

同一浏览器打开同一篇文章，**从上一次计数起，30 分钟内最多记 1 次**。刷新、返回文章或同时在多个标签页打开，都不额外计数，也不延长这 30 分钟。不同文章各算各的。例如 10:00 打开 A 记 1 次，10:29 刷新不计，10:30 再打开 A 才记第 2 次。一直停在文章上不会定时增加浏览量。

去重记录只保存在本站的浏览器存储中（文章路径、站点和到期时间），不设置访客 ID。换浏览器、换设备或清除站点数据后会重新计数，所以这不是独立读者人数。统计脚本或本地存储不可用时不重复尝试上报本次访问，但仍会单独查询并展示可用的浏览量。首页、预加载和目录锚点均不计数；只读查询有缓存，页面数字不会实时变化。此规则只影响启用后的新上报，不回算历史。

## 在 Vercel 开启

1. 在 Umami Cloud 或自托管 Umami v3.5 中添加博客域名，复制 **Website ID** 和官方跟踪脚本 URL。**不用**创建公开仪表盘或打开 Shirone 的旧全站统计开关；也不要再手工插入第二个 Umami 跟踪脚本。
2. 创建能读取该网站统计的 API 凭据。自托管请优先使用仅有该站点查看权限的账户。不要把令牌放在公开变量或浏览器脚本中。
3. 在 Vercel 项目的 **Settings → Environment Variables → Production** 配置以下变量，随后重新部署本次代码。静态站和 `/api/article-views` 函数须一起发布；仅复制 HTML 到静态主机不能提供数字。

| 变量 | 设置 |
| --- | --- |
| `PUBLIC_UMAMI_WEBSITE_ID` | Umami 站点 UUID；采集端和查询端使用同一个值。 |
| `PUBLIC_UMAMI_SCRIPT_URL` | Umami 仪表盘给出的 HTTPS 跟踪脚本，例如 `https://cloud.umami.is/script.js`。 |
| `UMAMI_API_TOKEN` | **仅服务端**：Umami Cloud API key，或自托管实例接受的 Bearer token。 |
| `UMAMI_STATS_START_DATE` | 统计开始日期，UTC `YYYY-MM-DD`，例如本站首次接入的日期。 |
| `UMAMI_API_BASE_URL` | 可选；默认 Umami Cloud `https://api.umami.is/v1`。自托管用自己实例的 `https://<host>/api`，Cloud 自定义区域按其 API 文档填写。 |

两个 `PUBLIC_` 值缺一时，不显示浏览量、不加载跟踪脚本、不调用读取接口。仅统计目前的 `/posts/.../` 路由，查询使用统一的尾斜杠；自托管请保持 Umami 默认的尾斜杠处理。若以后改变博客的永久链接规则，需同时调整采集和读取路径。如果依赖方未配置、服务不可用或返回无效数据，正文照常显示，不冒充 0。服务明确返回 0 时才显示「0 次浏览」。数据从开始采集后才有，受服务的数据保留期约束，不会补出启用前的历史 PV。

## 本地验证（不发送生产流量）

```bash
pnpm test:article-views                 # 接口契约测试，模拟上游
pnpm exec playwright install chromium   # 首次需安装浏览器
export PUBLIC_UMAMI_SCRIPT_URL='https://umami.example.invalid/script.js'
export PUBLIC_UMAMI_WEBSITE_ID='00000000-0000-4000-8000-000000000001'
pnpm test:article-views:site            # 用真实博客页面，模拟 tracker 和查询 API
```

浏览器套件会启动本地 Astro（如果端口 4321 已由自己的开发服务器占用，不必关闭；使用独立测试端口，并将 `TEST_BASE_URL` 指向按上述测试配置构建的本地预览）。测试不需要真实 API key。`pnpm dev` 和静态预览不提供 Vercel 函数；要按真实配置联调只读接口，请使用单独的 Vercel 预览部署、独立测试站点和对应的非生产凭据。

上线后，用没有该站点记录的浏览器从首页点击文章，应看到一次 **Umami pageview** 及一条独立的同源读取请求；在 30 分钟内刷新、返回或另开标签页，应仍能读到总数，但不会再发该文章的 pageview。打开另一篇可单独计数。窗口限制的是发起上报的次数，不保证 Umami 一定收到；网络失败不会在窗口内补发。
