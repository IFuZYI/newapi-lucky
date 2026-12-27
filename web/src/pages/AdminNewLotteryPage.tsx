import { DraftFields, DraftSteps } from '../components/Draft';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, toDateTimeLocal } from '../api';
import { useToast } from '../toast';

export function AdminNewLotteryPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState(() => {
    const now = new Date();
    const startAt = toDateTimeLocal(now);
    now.setDate(now.getDate() + 7);
    return {
      title: '',
      summary: '',
      description: '',
      rules: '',
      startAt,
      endAt: toDateTimeLocal(now),
      maxParticipants: '',
    };
  });
  const { title, summary, description, rules, startAt, endAt, maxParticipants } = form;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const startMs = new Date(startAt).getTime();
    const endMs = new Date(endAt).getTime();
    if (!title.trim()) {
      setError('请输入抽奖标题');
      return;
    }
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      setError('请填写有效的开始与结束时间');
      return;
    }
    if (endMs <= startMs) {
      setError('结束时间必须晚于开始时间');
      return;
    }
    let max: number | null = null;
    if (maxParticipants.trim()) {
      max = Number(maxParticipants);
      if (!Number.isInteger(max) || max < 1) {
        setError('人数上限必须是正整数');
        return;
      }
    }

    setSubmitting(true);
    try {
      const data = await api<{ lottery: { id: number } }>('/api/admin/lotteries', {
        method: 'POST',
        json: {
          title: title.trim(),
          summary,
          description,
          rules,
          startAt: startMs,
          endAt: endMs,
          maxParticipants: max,
        },
      });
      toast.success('草稿已创建，接着添加奖品');
      navigate(`/admin/lotteries/${data.lottery.id}?step=prizes`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="container page draft-page">
      <Link to="/admin" className="back-link">
        ← 返回管理后台
      </Link>
      <div className="page-head">
        <div>
          <h1>创建抽奖</h1>
        </div>
      </div>
      <div className="draft-sheet">
        <DraftSteps step={0} />
        <form className="panel form" onSubmit={submit}>
          <h2>基础信息</h2>
          <DraftFields value={form} change={setForm} />
          <p className="draft-note">保存后生成草稿，发布前可随时修改。</p>
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="form-actions">
            <button type="submit" className="btn btn--primary" disabled={submitting}>
              {submitting ? '正在创建…' : '保存草稿，添加奖品'}
            </button>
            <Link className="btn btn--ghost" to="/admin">
              取消
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
