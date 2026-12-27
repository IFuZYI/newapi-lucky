export function iso(ms) {
  if (ms === null || ms === undefined) return null;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function computePhase(lottery, now) {
  if (lottery.status === 'draft') return 'draft';
  if (lottery.status === 'cancelled') return 'cancelled';
  if (lottery.status === 'drawn') return 'drawn';
  if (now < lottery.start_at) return 'upcoming';
  if (now < lottery.end_at) return 'open';
  return 'ended';
}

export function lotteryBaseView(lottery, now) {
  return {
    id: lottery.id,
    mode: lottery.mode,
    pool: lottery.pool,
    game: lottery.game,
    theme: lottery.theme,
    ruleHash: lottery.rule_hash,
    title: lottery.title,
    summary: lottery.summary,
    description: lottery.description,
    rules: lottery.rules,
    status: lottery.status,
    phase: computePhase(lottery, now),
    startAt: iso(lottery.start_at),
    endAt: iso(lottery.end_at),
    maxParticipants: lottery.max_participants ?? null,
    seedCommitment: lottery.seed_commitment,
    createdAt: iso(lottery.created_at),
    updatedAt: iso(lottery.updated_at),
    publishedAt: iso(lottery.published_at),
    drawnAt: iso(lottery.drawn_at),
  };
}

export function lotterySummaryView(lottery, counts, now) {
  return {
    id: lottery.id,
    mode: lottery.mode,
    pool: lottery.pool,
    game: lottery.game,
    theme: lottery.theme,
    ruleHash: lottery.rule_hash,
    title: lottery.title,
    summary: lottery.summary,
    description: lottery.description,
    status: lottery.status,
    phase: computePhase(lottery, now),
    startAt: iso(lottery.start_at),
    endAt: iso(lottery.end_at),
    entryCount: Number(counts.entryCount ?? 0),
    prizeCount: Number(counts.prizeCount ?? 0),
    totalPrizeQuantity: Number(counts.totalPrizeQuantity ?? 0),
    seedCommitment: lottery.seed_commitment,
    createdAt: iso(lottery.created_at),
    drawnAt: iso(lottery.drawn_at),
  };
}

export function prizeView(prize, { admin = false } = {}) {
  const view = {
    id: prize.id,
    kind: prize.kind,
    probability: prize.probability,
    level: prize.level,
    cover: prize.cover,
    remaining: prize.remaining ?? prize.quantity,
    lotteryId: prize.lottery_id,
    name: prize.name,
    description: prize.description,
    quantity: prize.quantity,
    sortOrder: prize.sort_order,
    fileName: prize.file_name,
    fileSize: prize.file_size,
    fileMime: prize.file_mime,
  };
  if (admin) {
    view.fileSha256 = prize.file_sha256;
    view.codes = prize.codes;
  }
  return view;
}
