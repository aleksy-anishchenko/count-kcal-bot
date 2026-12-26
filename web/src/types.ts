export type Person = {
  id: string
  name: string
  handle: string
  avatar: number
  zone: string
  autoZone?: boolean
  added: number
  status: 'active' | 'blocked' | 'pending' | 'declined'
}

export type Invitation = {
  code: string
  created: number
  expires: number
  revoked?: boolean
  usedBy?: string
}

export type Directory = { people: Person[]; invites: Invitation[] }

export type Action =
  | { kind: 'create' }
  | { kind: 'revoke' | 'accept'; code: string }
  | { kind: 'approve' | 'decline' | 'block' | 'unblock'; id: string }
  | { kind: 'request' }
  | { kind: 'zone'; id: string; zone: string | null }

export interface DirectoryApi {
  load(viewerId?: string): Promise<Directory>
  apply(action: Action): Promise<Directory>
}

export function inviteStatus(invite: Invitation, now: number) {
  if (invite.usedBy) return 'used'
  if (invite.revoked) return 'revoked'
  return invite.expires <= now ? 'expired' : 'ready'
}
