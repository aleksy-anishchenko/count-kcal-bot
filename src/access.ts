import type { config } from './config.ts';
import { hasInvitationAccess } from './db/invites.ts';

export type AccessPolicy = Pick<typeof config, 'allowedUserIds' | 'ownerId' | 'miniAppUrl'>;

/** Один и тот же допуск в приложении и в чате. Сам по себе профиль права не даёт. */
export function hasAccess(id: number, policy: AccessPolicy): boolean {
  if (policy.allowedUserIds.includes(id)) return true;
  if (!policy.miniAppUrl) return policy.allowedUserIds.length === 0;
  return policy.ownerId !== null && (id === policy.ownerId || hasInvitationAccess(policy.ownerId, id));
}
