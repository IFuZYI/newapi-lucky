export type Phase = 'draft' | 'upcoming' | 'open' | 'ended' | 'drawn' | 'cancelled';

export interface User {
  id: number;
  username: string;
  email: string;
  displayName: string;
  groupName: string;
  role: number;
  isAdmin: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface Prize {
  id: number;
  lotteryId: number;
  name: string;
  description: string;
  quantity: number;
  sortOrder: number;
  fileName: string;
  fileSize: number;
  fileMime: string;
  fileSha256?: string;
}

export interface WinnerPerson {
  entryId: number;
  username: string;
  displayName: string;
  rank: number;
}

export interface WinnerGroup {
  prizeId: number;
  prizeName: string;
  winners: WinnerPerson[];
}

export interface ProofEntry {
  entryId: number;
  score: string;
}

export interface ProofPrize {
  prizeId: number;
  quantity: number;
  winnerEntryIds: number[];
}

export interface Proof {
  version: number;
  algorithm: string;
  seed: string;
  seedCommitment: string;
  lotteryId: number;
  drawnAt: number | string;
  entries: ProofEntry[];
  prizes: ProofPrize[];
}

export interface MyWin {
  prizeId: number;
  prizeName: string;
  prizeDescription: string;
  rank: number;
  drawnAt: string;
  downloadUrl: string;
}

export interface LotterySummary {
  id: number;
  title: string;
  description: string;
  status: string;
  phase: Phase;
  startAt: string;
  endAt: string;
  entryCount: number;
  prizeCount: number;
  totalPrizeQuantity: number;
  seedCommitment: string;
  createdAt: string;
  drawnAt: string | null;
}

export interface LotteryDetail {
  id: number;
  title: string;
  description: string;
  rules: string;
  status: string;
  phase: Phase;
  startAt: string;
  endAt: string;
  maxParticipants: number | null;
  seedCommitment: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  drawnAt: string | null;
  entryCount: number;
  prizes: Prize[];
  winners: WinnerGroup[];
  proof: Proof | null;
  seed: string | null;
  myEntry: { id: number; joinedAt: string } | null;
  myWins: MyWin[];
}

export interface EntryItem {
  entryId: number;
  lotteryId: number;
  lotteryTitle: string;
  lotteryStatus: string;
  phase: Phase;
  joinedAt: string;
  win: { prizeId: number; prizeName: string; rank: number } | null;
}

export interface WinItem {
  prizeId: number;
  prizeName: string;
  prizeDescription: string;
  lotteryId: number;
  lotteryTitle: string;
  rank: number;
  drawnAt: string;
  fileName: string;
  fileSize: number;
  fileMime: string;
  downloadUrl: string;
}

export interface AdminLotterySummary extends LotterySummary {
  winnerCount: number;
  createdBy: string;
}

export interface AdminWinner {
  prizeId: number;
  prizeName: string;
  rank: number;
  entryId: number;
  userId: number;
  username: string;
  email: string;
  displayName: string;
  drawnAt: string;
}

export interface AdminLotteryDetail {
  lottery: LotteryDetail & { seed?: string };
  prizes: Prize[];
  winners: AdminWinner[];
  proof: Proof | null;
  entryCount: number;
}

export interface Participant {
  entryId: number;
  userId: number;
  username: string;
  email: string;
  displayName: string;
  joinedAt: string;
  winner: { prizeId: number; prizeName: string; rank: number } | null;
}

export interface AdminUser {
  id: number;
  username: string;
  email: string;
  displayName: string;
  groupName: string;
  role: number;
  isAdmin: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  entryCount: number;
  winCount: number;
}

export interface AuditItem {
  id: number;
  action: string;
  actorUserId: number | null;
  actorUsername: string | null;
  targetType: string | null;
  targetId: string | null;
  detail: unknown;
  ip: string | null;
  createdAt: string;
}

export interface AdminStats {
  users: number;
  lotteries: number;
  entries: number;
  winners: number;
  storageBytes: number;
  recentAudit: AuditItem[];
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
