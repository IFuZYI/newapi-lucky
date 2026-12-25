export function writeAudit(
  db,
  { actorUserId = null, action, targetType = null, targetId = null, detail = null, ip = null, now = Date.now() },
) {
  db.prepare(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, detail_json, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    actorUserId,
    action,
    targetType,
    targetId === null || targetId === undefined ? null : String(targetId),
    detail === null || detail === undefined ? null : JSON.stringify(detail),
    ip,
    now,
  );
}
