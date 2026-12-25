import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, toDateTimeLocal } from '../api';
import { useToast } from '../toast';

export function AdminNewLotteryPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const now = new Date();
  const defaultEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [rules, setRules] = useState('');
  const [startAt, setStartAt] = useState(toDateTimeLocal(now));
  const [endAt, setEndAt] = useState(toDateTimeLocal(defaultEnd));
  const [maxParticipants, setMaxParticipants] = useState('');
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
          description,
          rules,
          startAt: startMs,
          endAt: endMs,
          maxParticipants: max,
        },
      });
      toast.success('草稿已创建，接着添加奖品文件');
      navigate(`/admin/lotteries/${data.lottery.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="container page page--narrow">
      <Link to="/admin" className="back-link">
        ← 返回管理后台
      </Link>
      <div className="page-head">
        <div>
          <h1>创建抽奖</h1>
          <p className="lead">先填写基础信息，创建草稿后再添加奖品文件并发布。</p>
        </div>
      </div>

      <form className="panel form" onSubmit={submit}>
        <label className="field">
          <span>抽奖标题</span>
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="例如：圣诞猫猫抽奖"
            maxLength={120}
            required
          />
        </label>

        <label className="field">
          <span>描述</span>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="向大家介绍这场抽奖"
            rows={3}
            maxLength={5000}
          />
        </label>

        <label className="field">
          <span>抽奖规则</span>
          <textarea
            value={rules}
            onChange={(event) => setRules(event.target.value)}
            placeholder="例如：每人参与一次，开奖后中奖者可在「我的」查看奖品文件。"
            rows={4}
            maxLength={5000}
          />
        </label>

        <div className="form-grid">
          <label className="field">
            <span>开始时间</span>
            <input type="datetime-local" value={startAt} onChange={(event) => setStartAt(event.target.value)} required />
          </label>
          <label className="field">
            <span>结束时间</span>
            <input type="datetime-local" value={endAt} onChange={(event) => setEndAt(event.target.value)} required />
          </label>
        </div>

        <label className="field">
          <span>人数上限（可选）</span>
          <input
            type="number"
            min={1}
            step={1}
            value={maxParticipants}
            onChange={(event) => setMaxParticipants(event.target.value)}
            placeholder="留空表示不限制"
          />
        </label>

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="form-actions">
          <button type="submit" className="btn btn--primary" disabled={submitting}>
            {submitting ? '正在创建…' : '创建草稿'}
          </button>
          <Link className="btn btn--ghost" to="/admin">
            取消
          </Link>
        </div>
      </form>
    </div>
  );
}
