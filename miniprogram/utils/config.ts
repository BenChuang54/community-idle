// utils/config.ts — 环境与本地存储配置（M1 唯一需要按环境改动的文件）

/**
 * 云开发环境 ID。
 * 留空 = 使用默认环境：只开通/创建了一个云开发环境时无需改动；
 * 多个环境时填写环境 ID（微信开发者工具 → 云开发控制台 → 环境名称旁可复制）。
 */
export const CLOUD_ENV_ID = ''

/** 本地会话缓存 key（wx.setStorage） */
export const STORAGE_KEY_SESSION = 'session'

/** 邀请码提示文案（真实邀请码在云函数 verifyInvite 内，不下发客户端） */
export const INVITE_HINT = '邀请码由小区管理员 / 物业群发放'
