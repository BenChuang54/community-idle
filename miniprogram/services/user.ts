// services/user.ts — 用户域服务：登录 / 邀请码准入 / 资料设置 / 环境自检
import { callCloud } from '../utils/cloud'

/** 静默登录：云函数 login 用 getWXContext 直取 openid，首次进入在 users 集合建档 */
export function login(): Promise<ISession> {
  return callCloud<ISession>('login')
}

/** 校验邀请码，通过后云端将当前用户标记为已准入 */
export function verifyInvite(code: string): Promise<{ ok: boolean; msg?: string }> {
  return callCloud('verifyInvite', { code })
}

/** 保存昵称头像楼栋（头像 fileID 由 uploadAvatar 先行上传云存储获得） */
export function updateProfile(profile: {
  nickname?: string
  avatarFileID?: string
  building?: string
}): Promise<{ ok: boolean; msg?: string }> {
  return callCloud('updateProfile', profile)
}

/** 环境自检：探测并自动补建缺失集合（SETUP 第 2 步验证用） */
export function setupCheck(): Promise<{
  ok: boolean
  env: string
  openid: string
  presentCollections: string[]
  createdCollections: string[]
  createFailed: { name: string; errMsg: string }[]
}> {
  return callCloud('setupCheck')
}

/** 上传头像到云存储 avatars/ 目录，返回 fileID（openid 由调用方从会话传入，避免服务间循环依赖） */
export function uploadAvatar(filePath: string, openid: string): Promise<string> {
  const ext = filePath.split('.').pop() || 'png'
  return wx.cloud
    .uploadFile({
      cloudPath: `avatars/${openid}-${Date.now()}.${ext}`,
      filePath,
    })
    .then((res) => res.fileID)
}
