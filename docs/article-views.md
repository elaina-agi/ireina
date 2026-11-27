# 文章浏览量：GoatCounter

正式博客 `https://blog.eriiagi.com` 使用站点 `elaina-agi.goatcounter.com`。文章日期旁显示「次浏览」；公开采集地址和脚本在 [统计配置](../src/analytics/config.ts)。不需要 API key、数据库或 Vercel 环境变量；不要另外粘贴默认脚本，以免重复统计。

## 上线只需做什么

1. 登录 GoatCounter，在站点设置里勾选 **Allow adding visitor counts on your website** 并保存。这只公开计数，不要求公开整个仪表盘。
2. 部署这版博客。只在正式域名请求 GoatCounter，本地或预览域名不会增加正式流量。
3. 从首页点进一篇文章，在 GoatCounter 后台看对应路径。公开数字最多缓存 **4 小时**；还没有数据、没有开放公开读数、请求失败时，数字隐藏，不冒充 0。接口确实返回 0 时才展示 0。

## 统计口径

- 同一浏览器对同一篇文章从上一次计数起 **30 分钟内最多上报一次**。刷新、开两个标签页、目录锚点都不会额外计数，也不延长原窗口。打开另一篇文章单独计算；一直停在页面不会定时上报。
- 禁用 SDK 的自动上报，只在文章实际打开时手动调用。每次手动调用带 `no_session: true`，因此**无需关闭全站 Sessions**。这不是独立人数；换设备或清除浏览器存储后会重新计数。
- 首页和预加载不计。DNT/GPC 开启或去重存储不可用时不上报。查询公开数字本身不是访问上报，仍可能向 GoatCounter 发送一次只读请求。广告拦截或网络故障可能导致漏记。
- 站内无刷新跳转和直接打开使用一致的路径；GoatCounter 去掉路径末尾的 `/`，读数使用同一个键。控制台和公开数字不保证同步；不导入旧服务的历史次数。

## 本地测试（模拟 GoatCounter）

```bash
pnpm test:article-views
pnpm exec playwright install chromium
pnpm test:article-views:site
```

浏览器测试拦截采集脚本和公开计数请求，不连接正式账号。已有其他本地开发服务器时，不必关闭；可用 `TEST_BASE_URL` 指向本版博客的独立本地预览。

官方说明：[公开计数器](https://www.goatcounter.com/help/visitor-counter) · [手动上报与 no_session](https://www.goatcounter.com/help/js)。
