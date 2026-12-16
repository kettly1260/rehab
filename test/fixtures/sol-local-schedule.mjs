import { createWorkoutItem, grantLocalRiskAcknowledgement } from '../../training-dose-pure.js';
import { compileWorkout } from '../../training-compiler-pure.js';

// Synthetic form transport only. No defaults, storage, sync, or app bootstrap.
export function readScheduleForm(form) {
  const goals = new Map();
  const availability = new Map();
  for (const [key, value] of form) {
    if (key.startsWith('goal:') && ['active', 'paused'].includes(value)) {
      const id = key.slice(5);
      if (!id || goals.has(id)) throw new Error('Duplicate or empty goal');
      goals.set(id, value);
      continue;
    }
    const match = /^(minutes|rest):(\d{4}-\d{2}-\d{2})$/.exec(key);
    if (!match) throw new Error('Invalid schedule field');
    const [, field, date] = match;
    const day = availability.get(date) ?? {};
    if (Object.hasOwn(day, field)) throw new Error('Duplicate schedule field');
    if (field === 'rest') {
      if (value !== 'on') throw new Error('Invalid rest day');
      day.rest = true;
    } else {
      const minutes = value === '' ? null : Number(value);
      if (minutes !== null && (!/^\d+$/.test(value) || minutes > 1440)) throw new Error('Invalid minutes');
      day.minutes = minutes;
    }
    availability.set(date, day);
  }
  return { goals, availability };
}

export function assessSchedule({ dates, planned, before }, { goals, availability }) {
  const issues = [];
  const daily = {};
  const goalSessions = Object.fromEntries([...goals].map(([id]) => [id, 0]));
  const plansByDate = (plans, date) => plans.filter((plan) => plan.date === date);
  const entries = (plan) => (plan.items || []).filter((item) => !item.deleted);
  for (const date of dates) {
    const day = availability.get(date);
    const minutes = day?.minutes ?? null;
    const plans = plansByDate(planned, date);
    const currentRx = new Set(plans.flatMap(entries).map((item) => item.prescriptionActionId).filter(Boolean));
    for (const item of plansByDate(before, date).flatMap(entries)) {
      if (item.prescriptionActionId && !currentRx.has(item.prescriptionActionId)) {
        issues.push({ code: 'prescription_removed', date });
      }
    }
    const sessions = new Map();
    for (const [index, plan] of plans.entries()) {
      for (const item of entries(plan)) {
        if (item.status === 'done') continue;
        const sessionId = item.sessionId ? `session:${item.sessionId}` : `plan:${index}`;
        if (!sessions.has(sessionId)) sessions.set(sessionId, { items: [], goals: new Set() });
        const session = sessions.get(sessionId);
        const workoutItem = createWorkoutItem({ ...item, itemId: `fixture-${session.items.length}` });
        session.items.push(item.userConfirmed === true && item.requiresUserConfirm
          ? grantLocalRiskAcknowledgement(workoutItem)
          : workoutItem);
        for (const id of new Set(item.goalIds || [])) {
          if (goals.get(id) === 'active') session.goals.add(id);
          else issues.push({ code: goals.has(id) ? 'paused_goal' : 'unknown_goal', date, goalId: id });
        }
      }
    }
    let lowerBoundSec = 0;
    /** @type {number | null} */
    let exactSec = 0;
    for (const session of sessions.values()) {
      for (const id of session.goals) goalSessions[id] += 1;
      const result = compileWorkout({ items: session.items, executionMode: 'continuous' }, { runId: 'sol-fixture' });
      const seconds = result.ok ? result.estimate.exactSec : null;
      if (result.ok) lowerBoundSec += result.estimate.lowerBoundSec;
      exactSec = exactSec === null || seconds === null ? null : exactSec + seconds;
    }
    daily[date] = { minutes, rest: day?.rest === true, exactSec, lowerBoundSec, sessions: sessions.size };
    if (sessions.size && day?.rest) issues.push({ code: 'rest_day', date });
    else if (sessions.size && minutes === 0) issues.push({ code: 'zero_budget', date });
    else if (minutes !== null && lowerBoundSec > minutes * 60) {
      issues.push({ code: 'over_budget', date, excessSecAtLeast: lowerBoundSec - minutes * 60 });
    } else if (minutes !== null && exactSec === null) issues.push({ code: 'duration_unknown', date });
  }
  return { ok: !issues.length, issues, goalSessions, daily,
    message: issues.length ? '可用时间或目标配置有冲突，本批计划未保存。请核对安排，保留处方。' : '' };
}
