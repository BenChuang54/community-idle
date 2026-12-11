// services/chat.ts — 私信域服务
import { callCloud } from '../utils/cloud'

export function chatList(): Promise<ICloudResult<{ chats: IChat[] }>> {
  return callCloud('chat', { action: 'list' })
}

export function openChat(itemId: string): Promise<ICloudResult<{ chatId: string; chat?: IChat }>> {
  return callCloud('chat', { action: 'open', itemId })
}

/** 增量拉取消息（3 秒轮询：after=最后一条 createdAt，首次传 0 拉全量）；peerBanned=对方被封禁（§5 提示条） */
export function fetchMsgs(
  chatId: string,
  after = 0
): Promise<ICloudResult<{ messages: IMessage[]; chat: IChat; peerBanned?: boolean; peer?: IPeer }>> {
  return callCloud('chat', { action: 'msgs', chatId, after })
}

export function markRead(chatId: string): Promise<ICloudResult<null>> {
  return callCloud('chat', { action: 'read', chatId })
}

// TODO(M3-内容安全): 文本消息唯一入口，接 msgSecCheck，见 utils/moderation.ts
export function sendText(chatId: string, text: string): Promise<ICloudResult<{ at: number }>> {
  return callCloud('chat', { action: 'sendText', chatId, text })
}

// TODO(M3-内容安全): 图片消息唯一入口，接 mediaCheckAsync，见 utils/moderation.ts
export function sendImageMsg(chatId: string, fileID: string): Promise<ICloudResult<{ at: number }>> {
  return callCloud('chat', { action: 'sendImage', chatId, fileID })
}

export function meetInvite(chatId: string, place: string, time: string, note: string): Promise<ICloudResult<{ at: number }>> {
  return callCloud('chat', { action: 'meetInvite', chatId, place, time, note })
}

export function meetRespond(chatId: string, msgId: string, accept: boolean): Promise<ICloudResult<{ status: string }>> {
  return callCloud('chat', { action: 'meetRespond', chatId, msgId, accept })
}

/** 上传聊天图片到云存储 chats/ 目录，返回 fileID */
export function uploadChatImage(filePath: string, openid: string): Promise<string> {
  const ext = filePath.split('.').pop() || 'jpg'
  return wx.cloud
    .uploadFile({ cloudPath: `chats/${openid}-${Date.now()}.${ext}`, filePath })
    .then((res) => res.fileID)
}
