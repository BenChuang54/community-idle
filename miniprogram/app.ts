// app.ts — 小区闲置 M1 骨架
import { initCloud } from './utils/cloud'

App({
  globalData: {
    // 登录会话缓存（openid / admitted 等），页面通过 getAuthService() 读取
    session: null as ISession | null,
  },

  onLaunch() {
    // 云开发初始化：env 留空 = 默认环境（只建了一个云开发环境时无需配置）
    initCloud()
  },
})
