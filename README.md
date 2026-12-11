# community-idle · 小区闲置物品买卖微信小程序

小区居民可发布/浏览/搜索闲置、私信议价、约定面交的微信小程序（含前后端）。目标打磨成可复用的社区二手交易产品模板。

- **项目定级**：L0（后续再评估升级）
- **承建**：软件与信息化小队（任务入口 = CTO）
- **技术方案**：Multica workspace 文档《小区闲置买卖小程序 · 技术方案 v1》，本地快照见 `../文档/`
- **任务追踪**：Multica issue TONG-50（开发总单）；M1 = TONG-51 / M2 = TONG-52 / M3 = TONG-53

## 技术栈（方案 v1 摘要）

- 前端：微信小程序原生 + TypeScript
- 后端：微信云开发 CloudBase（云函数 Node.js/TS + 文档数据库 + 云存储），个人版 19.9 元/月起
- 支付：MVP 不接入，线下扫码 + 面交
- 准入：邀请码 + 管理员审核（一小区一码）
- 主体：个体工商户（办理中，与开发并行）

## 快速开始（M1）

⚠️ 微信官方限制：测试号/游客模式不能开通云开发（只能看 UI）。跑通登录链路需正式 AppID——个人主体注册免费（约 10 分钟），见 **[SETUP.md](./SETUP.md)** 第 0 步；开通云开发 / 建集合 / 部署云函数也在同一文档，全程免费零采购。

## 目录结构（M1）

```
miniprogram/            # 小程序端（TS，开发者工具 useCompilerPlugins 直编）
  app.{ts,json,wxss}    # 入口 + 四个 tab（首页/发布/消息/我的）
  pages/
    index|publish|messages|profile/   # 四个 tab（M1 占位，index 含环境自检）
    login/                            # 首次进入：邀请码准入
    setup/                            # 准入后：昵称头像设置（头像昵称填写能力）
  services/user.ts      # 用户域服务（登录/邀请码/资料/自检）
  utils/                # cloud 调用封装 / 登录态守卫 / 环境配置
  assets/tabbar/        # tabBar 图标（scripts/gen_tabbar_icons.py 生成）
cloudfunctions/         # 云函数（Node.js，云端装依赖直部署）
  login/                # 静默登录：getWXContext 取 openid 落库 users
  verifyInvite/         # 邀请码校验（M1 测试码 XIAOQU-2026）
  updateProfile/        # 昵称头像落库
  setupCheck/           # 环境自检：5 集合探测
scripts/                # 开发辅助脚本
```

## 里程碑

- [ ] M1：前后端骨架 + 微信登录跑通（开发期用测试号，正式 AppID 待主体注册后替换）——已交付，待老板按 SETUP.md 验收
- [ ] M2：P0 功能（发布/浏览/搜索/详情/私信/面交约定/举报/个人中心/极简管理）
- [ ] M3：内容安全联调 + 内部真机测试 + 小程序备案 + 提审上线
