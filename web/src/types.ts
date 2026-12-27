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

export type Kind = 'file' | 'text' | 'code' | 'link';
export const kindNames = { file: '文件', text: '共享文本', code: '独立兑换码', link: '领取链接' };
export const modes = { manual: '手动开奖', timed: '定时开奖', full: '满员开奖', instant: '即抽即中' };
export const games = {
  classic: '经典抽奖',
  wheel: '幸运转盘',
  grid: '幸运九宫格',
  scratch: '刮刮乐',
  cards: '幸运翻牌',
  box: '神秘宝箱',
};
export interface Options {
  mode: keyof typeof modes;
  game: keyof typeof games;
  pool: 'fixed' | 'probability';
  theme: string | null;
  ruleHash: string | null;
}
export interface Prize {
  kind: Kind;
  codes?: number;
  remaining: number;
  cover: string;
  level: string;
  probability: number;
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

interface ProofBase {
  algorithm: string;
  seed: string;
  seedCommitment: string;
  lotteryId: number;
  drawnAt: number | string;
}
export interface UnifiedProof extends ProofBase {
  version: 1;
  entries: ProofEntry[];
  prizes: ProofPrize[];
}

export interface InstantProof extends ProofBase {
  version: 2;
  rules: {
    pool: Options['pool'];
    limit: number | null;
    prizes: Pick<Prize, 'id' | 'quantity' | 'probability'>[];
  };
  entries: { entryId: number; prizeId: number | null }[];
}
export type Proof = UnifiedProof | InstantProof;
export interface MyWin {
  prizeId: number;
  prizeName: string;
  prizeDescription: string;
  rank: number;
  drawnAt: string;
  kind: Kind;
  claimedAt?: string | null;
  downloadUrl: string | null;
}

export interface LotterySummary extends Options {
  id: number;
  title: string;
  summary: string;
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

export interface LotteryDetail extends Options {
  result: 'won' | 'lost' | 'pending' | null;
  id: number;
  title: string;
  summary: string;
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
  result: 'won' | 'lost' | 'pending';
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
  kind: Kind;
  claimedAt?: string | null;
  downloadUrl: string | null;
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
  pending: number;
  inventory: number;
  trend: { day: string; n: number }[];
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
