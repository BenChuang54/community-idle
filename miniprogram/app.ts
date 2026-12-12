// app.ts — 小区闲置 M1 骨架
import { initCloud } from './utils/cloud'
import { ensureSession } from './utils/auth'
import { listItems } from './services/item'
import { chatList } from './services/chat'

App({
  globalData: {
    // 登录会话缓存（openid / admitted 等），页面通过 getAuthService() 读取
    session: null as ISession | null,
  },

  onLaunch() {
    // 云开发初始化：env 留空 = 默认环境（只建了一个云开发环境时无需配置）
    initCloud()
    // 预热首页/消息两条首拉链路：与登录回填并行发起（函数间无依赖，只需 OPENID），
    // 把云函数冷启动藏进启动期；结果直接丢弃，页面 onShow 各自照常拉取。
    void listItems({ page: 1 }).catch(() => {})
    void chatList().catch(() => {})
    // 启动即回填会话到 globalData：detail/chat/me/publish/settings 直接读 globalData.session，
    // 只靠页面触发会冷启动为 null（storage 命中路径无人回写）。失败静默，页面各自兜底。
    void ensureSession().catch(() => {})
  },
})
