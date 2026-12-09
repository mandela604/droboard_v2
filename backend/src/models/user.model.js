/**
 * models/user.model.js — identity, auth, sessions, audit.
 * IDs: custom prefixed strings (usr_…) as _id. Never expose internals.
 */
const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  fullName: { type: String, required: true, trim: true },
  username: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
  // Old handles stay resolvable after a username change so shared profile
  // links (?u=oldhandle) keep working. A new account may still claim one.
  previousUsernames: { type: [String], default: [], index: true },
  usernameChangedAt: { type: Date, default: null },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
  emailVerified: { type: Boolean, default: false },
  emailVerifiedAt: { type: Date, default: null },
  emailVerifyTokenHash: { type: String, default: null, select: false },
  resetTokenHash: { type: String, default: null, select: false },
  resetExpiresAt: { type: Date, default: null },
  phone: { type: String, default: null, sparse: true },
  phoneVerified: { type: Boolean, default: false },
  pendingEmail: { type: String, default: null, lowercase: true, trim: true },
  pendingEmailTokenHash: { type: String, default: null, select: false },
  pendingEmailExpiresAt: { type: Date, default: null },
  passwordHash: { type: String, default: null, select: false }, // null = OAuth-only
  authProvider: { type: String, enum: ['local', 'google'], default: 'local' },
  providerId: { type: String, default: null },
  avatar: { type: String, default: '' },
  cover: { type: String, default: '' },
  bio: { type: String, default: '' },
  location: { type: String, default: '' },
  about: { type: mongoose.Schema.Types.Mixed, default: null },
  genres: { type: [String], default: [] },
  country: { type: String, default: '' },
  locale: { type: String, default: 'en' },
  // MFA (TOTP + backup codes, enforced per role)
  mfaEnabled: { type: Boolean, default: false },
  mfaSecret: { type: String, default: null, select: false }, // encrypted at rest
  mfaBackupCodes: { type: [String], default: [], select: false }, // hashed, single-use
  mfaEnrolledAt: { type: Date, default: null },
  // roles[] drives MFA enforcement + RBAC; primaryRole for display
  roles: { type: [String], default: ['reader'], index: true }, // reader|writer|senior_editor|chief_editor|finance|admin|marketing
  primaryRole: { type: String, default: 'reader' },
  // console-curated extra role labels (Marketing, Support, Moderator…) — additive display
  platformRoles: { type: [String], default: [] },
  status: { type: String, enum: ['active', 'suspended', 'banned', 'pending_verification'], default: 'active', index: true },
  suspendedReason: { type: String, default: '' },
  // login protection
  failedLoginCount: { type: Number, default: 0 },
  lockedUntil: { type: Date, default: null },
  lastLoginAt: { type: Date, default: null },
  lastSeenAt: { type: Date, default: null },
  lastLoginIp: { type: String, default: '' },
  // referrals
  referralCode: { type: String, unique: true, sparse: true, index: true },
  referredByUserId: { type: String, ref: 'User', default: null },
  // Editor-invite code (senior_editor only). Signup with it ⇒ writer role +
  // auto-assigned to that editor. Separate from referralCode (reader/coin program).
  editorInviteCode: { type: String, unique: true, sparse: true, index: true },
  settings: {
    theme: { type: String, default: 'dark' },
    notifications: { type: Boolean, default: true },
    notificationChannels: { type: mongoose.Schema.Types.Mixed, default: null },
    privacy: { type: String, default: 'public' },
    readingActivity: { type: Boolean, default: true },
  },
  termsVersion: { type: String, default: '' },
  // Denormalized activity counters. Read directly by profile + console views
  // so a page of users never needs a cross-collection aggregate; each is
  // $inc'd by the write that creates/destroys the row it counts.
  followerCount: { type: Number, default: 0, min: 0 },
  followingCount: { type: Number, default: 0, min: 0 },
  postCount: { type: Number, default: 0, min: 0 },
  commentCount: { type: Number, default: 0, min: 0 },
  // Total seconds actually spent in the reader pages (heartbeats from
  // ReaderTrack). Single source for "hours read" on profile + library.
  readingSeconds: { type: Number, default: 0, min: 0 },
  // super-admin console extras (admin-curated, additive)
  adminNotes: { type: String, default: '' },
  authorGenre: { type: String, default: '' }, // admin-curated primary genre for writers
  deletedAt: { type: Date, default: null }, // soft delete
}, { timestamps: true });


// Refresh-token families (rotation + reuse detection)
const refreshFamilySchema = new mongoose.Schema({
  familyId: { type: String, required: true, unique: true, index: true },
  userId: { type: String, ref: 'User', required: true, index: true },
  currentHash: { type: String, required: true },
  prevHash: { type: String, default: null },
  reused: { type: Boolean, default: false }, // reuse detected → family burned
  mfaAt: { type: Date, default: null }, // last step-up, for requireFreshMfa
  ip: { type: String, default: '' },
  ua: { type: String, default: '' },
  expiresAt: { type: Date, required: true, index: true },
}, { timestamps: true });

// Admin audit log (every admin action; fire-and-forget from middleware)
const auditLogSchema = new mongoose.Schema({
  actorId: { type: String, ref: 'User', required: true, index: true },
  actorRole: { type: String, default: '', index: true }, // primaryRole at write time — staff-scope filter without joins
  action: { type: String, required: true, index: true }, // e.g. withdrawal.approved
  entity: { type: String, default: '' },
  entityId: { type: String, default: '', index: true },
  diff: { type: mongoose.Schema.Types.Mixed, default: null },
  ip: { type: String, default: '' },
  ua: { type: String, default: '' },
  at: { type: Date, default: Date.now, index: true },
}, { timestamps: false });
auditLogSchema.index({ at: -1 });
auditLogSchema.index({ actorRole: 1, at: -1 });

module.exports = {
  User: mongoose.model('User', userSchema),
  RefreshFamily: mongoose.model('RefreshFamily', refreshFamilySchema),
  AuditLog: mongoose.model('AuditLog', auditLogSchema),
};
