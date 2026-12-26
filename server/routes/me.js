import { Router } from 'express';
import { requireAuth } from '../auth.js';
import { iso } from '../views.js';
import { computePhase } from '../views.js';

export function createMeRouter({ db }) {
  const router = Router();
  router.use(requireAuth);

  const listEntries = db.prepare(`
    SELECT e.id AS entry_id, e.joined_at,
           l.id AS lottery_id, l.title, l.status,l.mode, l.start_at, l.end_at,
           w.prize_id, w.rank, p.name AS prize_name
    FROM entries e
    JOIN lotteries l ON l.id = e.lottery_id
    LEFT JOIN winners w ON w.entry_id = e.id
    LEFT JOIN prizes p ON p.id = w.prize_id
    WHERE e.user_id = ?
    ORDER BY e.joined_at DESC, e.id DESC
  `);
  const listWins = db.prepare(`
    SELECT w.prize_id, w.rank, w.drawn_at,
           p.name AS prize_name, p.description AS prize_description,
           p.kind,(SELECT claimed_at FROM prize_claims WHERE winner_id=w.id) claimed_at, p.file_name, p.file_size, p.file_mime,
           l.id AS lottery_id, l.title AS lottery_title
    FROM winners w
    JOIN prizes p ON p.id = w.prize_id
    JOIN lotteries l ON l.id = w.lottery_id
    WHERE w.user_id = ?
    ORDER BY w.drawn_at DESC, w.id DESC
  `);

  router.get('/entries', (req, res) => {
    const items = listEntries.all(req.user.id).map((row) => ({
      entryId: row.entry_id,
      lotteryId: row.lottery_id,
      lotteryTitle: row.title,
      lotteryStatus: row.status,
      phase: computePhase({ status: row.status, start_at: row.start_at, end_at: row.end_at }, req.now),
      joinedAt: iso(row.joined_at),
      result: row.prize_id
        ? 'won'
        : row.mode === 'instant' || row.status === 'drawn'
          ? 'lost'
          : 'pending',
      win: row.prize_id ? { prizeId: row.prize_id, prizeName: row.prize_name, rank: row.rank } : null,
    }));
    res.json({ items });
  });

  router.get('/wins', (req, res) => {
    const items = listWins.all(req.user.id).map((row) => ({
      prizeId: row.prize_id,
      prizeName: row.prize_name,
      prizeDescription: row.prize_description,
      lotteryId: row.lottery_id,
      lotteryTitle: row.lottery_title,
      rank: row.rank,
      drawnAt: iso(row.drawn_at),
      fileName: row.file_name,
      fileSize: row.file_size,
      fileMime: row.file_mime,
      kind: row.kind,
      claimedAt: iso(row.claimed_at),
      downloadUrl: row.kind === 'file' ? `/api/prizes/${row.prize_id}/file` : null,
    }));
    res.json({ items });
  });

  return router;
}
