import { verifyInstant } from '../../../shared/instant.js';
import { useCallback, useEffect, useState } from 'react';
import type { Proof, UnifiedProof } from '../types';

interface Step {
  label: string;
  ok: boolean;
}

interface VerifyResult {
  ok: boolean;
  steps: Step[];
}

interface VerifyContext {
  lotteryId: number;
  seedCommitment: string;
  prizes: { id: number; quantity: number; probability: number }[];
  winnerEntries: { prizeId: number; entryId: number }[];
}

function hexToBytes(hex: string): Uint8Array {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) throw new Error('invalid hex');
  const out = new Uint8Array(hex.length / 2);
  for (let index = 0; index < out.length; index += 1) {
    out[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function verifyProof(proof: UnifiedProof, context: VerifyContext): Promise<VerifyResult> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto unavailable');

  const steps: Step[] = [];
  const structureOk =
    proof.version === 1 && proof.algorithm === 'HMAC-SHA256' && proof.lotteryId === context.lotteryId;
  steps.push({ label: '证明结构与抽奖 ID 校验', ok: structureOk });

  const bindingOk = proof.seedCommitment === context.seedCommitment;
  steps.push({ label: '开奖前承诺绑定校验', ok: bindingOk });

  const seedBytes = hexToBytes(proof.seed);
  const digest = new Uint8Array(await subtle.digest('SHA-256', seedBytes as BufferSource));
  const commitmentOk = bytesToHex(digest) === proof.seedCommitment && bindingOk;
  steps.push({ label: '种子承诺校验', ok: commitmentOk });

  const key = await subtle.importKey(
    'raw',
    seedBytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const scored: { entryId: number; score: string }[] = [];
  for (const entry of proof.entries) {
    const message = new TextEncoder().encode(`${proof.lotteryId}:${entry.entryId}`);
    const signature = new Uint8Array(await subtle.sign('HMAC', key, message));
    scored.push({ entryId: entry.entryId, score: bytesToHex(signature) });
  }
  scored.sort((a, b) => {
    if (a.score < b.score) return -1;
    if (a.score > b.score) return 1;
    return a.entryId - b.entryId;
  });

  const orderOk =
    scored.length === proof.entries.length &&
    scored.every(
      (entry, index) =>
        entry.entryId === proof.entries[index].entryId && entry.score === proof.entries[index].score,
    );
  steps.push({ label: '得分排序校验', ok: orderOk });

  const allocated: { prizeId: number; quantity: number; winnerEntryIds: number[] }[] = [];
  let cursor = 0;
  for (const prize of proof.prizes) {
    const ids: number[] = [];
    for (let count = 0; count < prize.quantity && cursor < scored.length; count += 1) {
      ids.push(scored[cursor].entryId);
      cursor += 1;
    }
    allocated.push({ prizeId: prize.prizeId, quantity: prize.quantity, winnerEntryIds: ids });
  }
  const allocationOk =
    allocated.length === proof.prizes.length &&
    allocated.every(
      (item, index) =>
        item.prizeId === proof.prizes[index].prizeId &&
        item.quantity === proof.prizes[index].quantity &&
        JSON.stringify(item.winnerEntryIds) === JSON.stringify(proof.prizes[index].winnerEntryIds),
    );
  const prizeListOk =
    proof.prizes.length === context.prizes.length &&
    context.prizes.every(
      (prize, index) =>
        proof.prizes[index].prizeId === prize.id && proof.prizes[index].quantity === prize.quantity,
    );
  steps.push({ label: '中奖分配与奖品列表校验', ok: allocationOk && prizeListOk });

  const knownPrizeIds = new Set(context.prizes.map((prize) => prize.id));
  const winnerListOk =
    context.winnerEntries.every((winner) => knownPrizeIds.has(winner.prizeId)) &&
    context.prizes.every((prize) => {
      const expectedIds = context.winnerEntries
        .filter((winner) => winner.prizeId === prize.id)
        .map((winner) => winner.entryId);
      const actualIds = proof.prizes.find((item) => item.prizeId === prize.id)?.winnerEntryIds ?? [];
      return JSON.stringify(expectedIds) === JSON.stringify(actualIds);
    });
  steps.push({ label: '中奖名单核对', ok: winnerListOk });

  return { ok: steps.every((step) => step.ok), steps };
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="copy-btn"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        } catch {
          // Clipboard may be unavailable on insecure origins.
        }
      }}
    >
      {copied ? '已复制' : '复制'}
    </button>
  );
}

export function ProofPanel({
  proof,
  seedCommitment,
  lotteryId,
  prizes,
  winnerEntries,
  ruleHash,
  entryCount,
}: {
  proof: Proof | null;
  ruleHash?: string | null;
  entryCount?: number;
  seedCommitment: string;
  lotteryId: number;
  prizes: { id: number; quantity: number; probability: number }[];
  winnerEntries: { prizeId: number; entryId: number }[];
}) {
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const run = useCallback(async () => {
    if (!proof) return;
    setChecking(true);
    setError(null);
    try {
      if (proof.version === 2) {
        const ok = await verifyInstant(proof, {
          lotteryId,
          seedCommitment,
          prizes,
          winnerEntries,
          ruleHash,
          entryCount,
        });
        setResult({ ok, steps: [{ label: '种子、规则摘要、参与顺序与逐次库存回放', ok }] });
        return;
      }
      setResult(await verifyProof(proof, { lotteryId, seedCommitment, prizes, winnerEntries }));
    } catch {
      setResult(null);
      setError(
        '当前环境不支持浏览器端验证（需要 HTTPS 或 localhost）。可以复制种子与证明，用相同算法自行验证。',
      );
    } finally {
      setChecking(false);
    }
  }, [proof, lotteryId, seedCommitment, prizes, winnerEntries, ruleHash, entryCount]);

  useEffect(() => {
    setResult(null);
    setError(null);
    void run();
  }, [run]);

  if (!proof) {
    return (
      <section data-block="proof" className="panel proof proof--pending">
        {ruleHash && <p className="code-value">规则摘要 {ruleHash}</p>}
        <div className="section-head">
          <h2>开奖承诺</h2>
          <span className="muted">开奖前公示</span>
        </div>
        <p className="proof__hint">
          创建抽奖时已生成随机种子，并在此公示它的 SHA-256
          承诺。开奖时会公开种子与完整复核材料；验证还会核对开奖前承诺、奖品列表与中奖名单。
        </p>
        <div className="code-row">
          <span className="code-label">承诺值</span>
          <code className="code-value">{seedCommitment}</code>
          <CopyButton value={seedCommitment} />
        </div>
      </section>
    );
  }

  return (
    <section data-block="proof" className="panel proof">
      <div className="section-head">
        <h2>开奖证明</h2>
        <span
          className={`verify-badge ${result?.ok ? 'verify-badge--ok' : result ? 'verify-badge--bad' : ''}`}
        >
          {checking ? '验证中…' : result ? (result.ok ? '验证通过' : '验证失败') : '等待验证'}
        </span>
      </div>
      <p className="proof__hint">
        {proof.version === 2 ? (
          <>即抽即中 · 按参与顺序复算每次抽奖与剩余库存。规则摘要 {ruleHash}</>
        ) : (
          <>
            算法：{proof.algorithm}，种子为 32 字节随机数。每个参与条目计算 HMAC-SHA256(种子,
            "抽奖ID:条目ID")，按得分升序排列后依次分配奖品。验证会检查种子与开奖前承诺、奖品列表及中奖名单是否一致。
          </>
        )}
      </p>
      <p className="proof__hint">
        信任边界：种子由服务器生成并保存在数据库中，拥有数据库权限的运营方仍可能在开奖前得知种子；该证明能防止开奖后替换种子或篡改排序，但不能证明运营方事先不知道结果。
      </p>
      <div className="code-row">
        <span className="code-label">种子</span>
        <code className="code-value">{proof.seed}</code>
        <CopyButton value={proof.seed} />
      </div>
      <div className="code-row">
        <span className="code-label">承诺值</span>
        <code className="code-value">{proof.seedCommitment}</code>
        <CopyButton value={proof.seedCommitment} />
      </div>
      {result ? (
        <ul className="verify-steps">
          {result.steps.map((step) => (
            <li key={step.label} className={step.ok ? 'ok' : 'bad'}>
              <span aria-hidden="true">{step.ok ? '✓' : '✗'}</span>
              {step.label}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="form-error">{error}</p> : null}
      <button type="button" className="btn btn--ghost btn--sm" onClick={run} disabled={checking}>
        {checking ? '正在验证…' : '重新验证'}
      </button>
    </section>
  );
}
