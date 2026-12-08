import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Database, Row } from './db';
import { one } from './db';

export const modules = ['Enrolments','SIS','LMS','CBT/Exams'] as const;
export const operatorRoles = ['owner','ops','finance','support'];
export const countryCode = /^[A-Z]{2}$/;
export const currencyCode = /^[A-Z]{3}$/;
export const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
export const secretRef = /^[A-Z][A-Z0-9_]{2,79}$/;
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export function same(a: string, b: string) {
  return Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
export type Actor = { subject: string; email: string; applicantId?:string; broker?:string; memberships: Row[] };
export const globalOwner = (actor: Actor) => actor.memberships.some(m => m.role === 'owner' && !m.country && !m.tenant_id);
export const anyOperator = (actor: Actor) => actor.memberships.some(m => !m.tenant_id && operatorRoles.includes(m.role));
export function can(actor: Actor, roles: string[], country?: string, tenant?: string) {
  return globalOwner(actor) || actor.memberships.some(m => roles.includes(m.role) && (
    m.tenant_id ? m.tenant_id === tenant && m.country === country : !m.country || m.country === country
  ));
}
export function requireRole(actor: Actor, roles: string[], country?: string, tenant?: string) {
  if (!can(actor, roles, country, tenant)) throw new ForbiddenException('You do not have access to this action.');
}

export async function getTenant(db: Database, tenantId: string) {
  const tenant = await one(db, 'SELECT * FROM tenants WHERE id=$1', [tenantId]);
  if (!tenant) throw new NotFoundException('School not found.');
  return tenant;
}

export function schoolStatus(tenant: Row, now = Date.now()) {
  if (tenant.status === 'archived') return 'archived';
  if (tenant.hold || tenant.status === 'suspended') return 'suspended';
  if (tenant.status === 'pending') return 'pending';
  if (tenant.access_until && new Date(tenant.access_until).getTime() <= now) {
    if (tenant.grace_until && new Date(tenant.grace_until).getTime() > now) return 'grace';
    return 'expired';
  }
  return tenant.status;
}

export function evaluateAccess(tenant: Row, grant: Row | undefined, policy: string, now = Date.now()) {
  const state = schoolStatus(tenant, now);
  const eligible = ['active','trialing','grace'].includes(state);
  const allowed = Boolean(eligible && grant?.enabled && grant.readiness === 'ready');
  const windows: Record<string, number> = { live: 0, short: 60_000, long: 900_000 };
  const deadline = [tenant.access_until, tenant.grace_until]
    .map(value => value ? new Date(value).getTime() : Infinity)
    .filter(value => value > now);
  const expires = Math.min(now + (windows[policy] ?? 60_000), ...deadline);
  return {
    tenantId: tenant.id, country: tenant.country, educationSector:tenant.education_sector, state, allowed,
    reason: allowed ? 'eligible' : !eligible ? state : !grant?.enabled ? 'not_entitled' : 'not_ready',
    revision: tenant.revision, policy, issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(expires).toISOString(), cacheSeconds: Math.floor((expires - now) / 1000),
  };
}

export function addDays(day: string, count: number) {
  const value = new Date(day + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0,10);
}
export function nextPeriod(day: string, interval: 'monthly' | 'annual', anchorDay = Number(day.slice(8, 10))) {
  const [year, month] = day.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1 + (interval === 'annual' ? 12 : 1), 1));
  const last = new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate();
  start.setUTCDate(Math.min(anchorDay,last));
  return start.toISOString().slice(0,10);
}
export const today = () => new Date().toISOString().slice(0,10);
