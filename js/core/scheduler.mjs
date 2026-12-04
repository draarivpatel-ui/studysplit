export const JUDGE_CRUNCH_SCENARIO = Object.freeze({
  id: 'three-exam-fourteen-day-crunch',
  title: '3 exams in 14 days',
  days: 14,
  sessionMinutes: 30,
  dailyCapacityMinutes: Object.freeze([90, 90, 75, 75, 120, 120, 75, 90, 90, 75, 120, 120, 90, 90]),
  exams: Object.freeze([
    Object.freeze({
      id: 'biology',
      name: 'Biology',
      examDay: 5,
      topics: Object.freeze([
        Object.freeze({ id: 'cell-respiration', name: 'Cell respiration', minutes: 90 }),
        Object.freeze({ id: 'genetics', name: 'Genetics', minutes: 90 }),
        Object.freeze({ id: 'ecology', name: 'Ecology', minutes: 60 })
      ])
    }),
    Object.freeze({
      id: 'chemistry',
      name: 'Chemistry',
      examDay: 9,
      topics: Object.freeze([
        Object.freeze({ id: 'stoichiometry', name: 'Stoichiometry', minutes: 90 }),
        Object.freeze({ id: 'acids-bases', name: 'Acids and bases', minutes: 90 }),
        Object.freeze({ id: 'thermodynamics', name: 'Thermodynamics', minutes: 120 })
      ])
    }),
    Object.freeze({
      id: 'calculus',
      name: 'Calculus',
      examDay: 14,
      topics: Object.freeze([
        Object.freeze({ id: 'limits', name: 'Limits', minutes: 90 }),
        Object.freeze({ id: 'derivatives', name: 'Derivatives', minutes: 120 }),
        Object.freeze({ id: 'integrals', name: 'Integrals', minutes: 150 })
      ])
    })
  ])
});

function assertPositiveInteger(value, label) {
  if (!Number.isInteger(value) || value <= 0) throw new TypeError(`${label} must be a positive integer`);
}

function validateScenario(scenario) {
  if (!scenario || typeof scenario !== 'object') throw new TypeError('scenario must be an object');
  assertPositiveInteger(scenario.days, 'scenario days');
  assertPositiveInteger(scenario.sessionMinutes, 'session minutes');
  if (!Array.isArray(scenario.dailyCapacityMinutes) || scenario.dailyCapacityMinutes.length !== scenario.days) {
    throw new TypeError('daily capacity must cover every scenario day');
  }
  for (const capacity of scenario.dailyCapacityMinutes) assertPositiveInteger(capacity, 'daily capacity');
  if (!Array.isArray(scenario.exams) || scenario.exams.length === 0) throw new TypeError('scenario needs exams');
  for (const exam of scenario.exams) {
    assertPositiveInteger(exam.examDay, `${exam.name} exam day`);
    if (exam.examDay > scenario.days) throw new RangeError(`${exam.name} exam day is outside the scenario`);
    if (!Array.isArray(exam.topics) || exam.topics.length === 0) throw new TypeError(`${exam.name} needs topics`);
    for (const topic of exam.topics) {
      assertPositiveInteger(topic.minutes, `${topic.name} minutes`);
      const units = Math.ceil(topic.minutes / scenario.sessionMinutes);
      if (units > exam.examDay) throw new RangeError(`${topic.name} cannot be spaced inside its exam window`);
    }
  }
  return scenario;
}

function topicUnits(exam, topic, sessionMinutes) {
  const units = [];
  let remaining = topic.minutes;
  let unit = 0;
  while (remaining > 0) {
    const minutes = Math.min(sessionMinutes, remaining);
    units.push({
      key: `${exam.id}:${topic.id}:${unit}`,
      examId: exam.id,
      examName: exam.name,
      examDay: exam.examDay,
      topicId: topic.id,
      topicName: topic.name,
      unit,
      minutes,
      kind: unit === 0 ? 'first pass' : 'spaced review'
    });
    remaining -= minutes;
    unit += 1;
  }
  return units;
}

function idealDayForUnit(unit, count, deadline) {
  return Math.floor(((unit + 0.5) * deadline) / count) + 1;
}

function sessionsForScenario(scenario) {
  const sessions = [];
  for (const exam of scenario.exams) {
    for (const topic of exam.topics) {
      const units = topicUnits(exam, topic, scenario.sessionMinutes);
      units.forEach((session) => {
        sessions.push({
          ...session,
          unitCount: units.length,
          idealDay: idealDayForUnit(session.unit, units.length, exam.examDay)
        });
      });
    }
  }
  return sessions.sort((a, b) => (
    a.examDay - b.examDay
    || a.examId.localeCompare(b.examId)
    || a.topicId.localeCompare(b.topicId)
    || a.unit - b.unit
  ));
}

function groupByTopic(sessions) {
  const groups = new Map();
  for (const session of sessions) {
    const key = `${session.examId}:${session.topicId}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(session);
  }
  for (const group of groups.values()) group.sort((a, b) => a.unit - b.unit);
  return groups;
}

function greedyInitialPlacements(sessions, scenario) {
  const placements = {};
  const loads = Array(scenario.days).fill(0);
  const examCounts = Array.from({ length: scenario.days }, () => new Map());
  const topicDays = new Map();
  const ordered = [...sessions].sort((a, b) => (
    a.unit - b.unit
    || a.examDay - b.examDay
    || a.idealDay - b.idealDay
    || a.examId.localeCompare(b.examId)
    || a.topicId.localeCompare(b.topicId)
  ));

  for (const session of ordered) {
    const topicKey = `${session.examId}:${session.topicId}`;
    const previousKey = `${session.examId}:${session.topicId}:${session.unit - 1}`;
    const previousDay = session.unit === 0 ? 0 : placements[previousKey];
    const lower = session.unit === 0 ? 1 : previousDay + 1;
    const upper = session.examDay - (session.unitCount - session.unit - 1);
    let bestDay = Math.max(1, Math.min(session.examDay, session.idealDay));
    let bestScore = Infinity;

    for (let day = lower; day <= upper; day += 1) {
      const afterMinutes = loads[day - 1] + session.minutes;
      const overflow = Math.max(0, afterMinutes - scenario.dailyCapacityMinutes[day - 1]);
      const utilization = afterMinutes / scenario.dailyCapacityMinutes[day - 1];
      const sameExam = examCounts[day - 1].get(session.examId) || 0;
      const adjacent = [-1, 1].reduce((sum, offset) => (
        sum + (topicDays.get(topicKey)?.has(day + offset) ? 1 : 0)
      ), 0);
      const score = overflow * 10000
        + utilization * utilization * 120
        + Math.abs(day - session.idealDay) * 9
        + (session.unit === 0 ? (day - 1) * 10 : 0)
        + sameExam * 8
        + adjacent * 16;
      if (score < bestScore) {
        bestScore = score;
        bestDay = day;
      }
    }

    placements[session.key] = bestDay;
    loads[bestDay - 1] += session.minutes;
    examCounts[bestDay - 1].set(session.examId, (examCounts[bestDay - 1].get(session.examId) || 0) + 1);
    if (!topicDays.has(topicKey)) topicDays.set(topicKey, new Set());
    topicDays.get(topicKey).add(bestDay);
  }
  return placements;
}

function buildDayStates(placements, sessions, scenario) {
  const days = scenario.dailyCapacityMinutes.map((capacity, index) => ({
    day: index + 1,
    capacityMinutes: capacity,
    scheduledMinutes: 0,
    sessions: []
  }));
  for (const session of sessions) {
    const dayNumber = placements[session.key];
    const scheduled = { ...session, day: dayNumber };
    days[dayNumber - 1].sessions.push(scheduled);
    days[dayNumber - 1].scheduledMinutes += session.minutes;
  }
  for (const day of days) {
    day.sessions.sort((a, b) => (
      a.examDay - b.examDay
      || a.examId.localeCompare(b.examId)
      || a.topicId.localeCompare(b.topicId)
      || a.unit - b.unit
    ));
  }
  return days;
}

function utilizationStats(days) {
  const utilizations = days.map((day) => day.scheduledMinutes / day.capacityMinutes);
  const mean = utilizations.reduce((sum, value) => sum + value, 0) / utilizations.length;
  const variance = utilizations.reduce((sum, value) => sum + (value - mean) ** 2, 0) / utilizations.length;
  const coefficient = mean ? Math.sqrt(variance) / mean : 0;
  const minutes = days.map((day) => day.scheduledMinutes);
  return {
    coefficient,
    meanUtilization: mean * 100,
    peakMinutes: Math.max(...minutes),
    lightestMinutes: Math.min(...minutes),
    spreadMinutes: Math.max(...minutes) - Math.min(...minutes),
    overflowMinutes: days.reduce((sum, day) => sum + Math.max(0, day.scheduledMinutes - day.capacityMinutes), 0),
    overloadedDays: days.filter((day) => day.scheduledMinutes > day.capacityMinutes).map((day) => day.day)
  };
}

function clusteredExamCost(days) {
  let cost = 0;
  for (const day of days) {
    const counts = new Map();
    for (const session of day.sessions) counts.set(session.examId, (counts.get(session.examId) || 0) + 1);
    for (const count of counts.values()) if (count > 1) cost += (count - 1) * 7;
  }
  return cost;
}

function adjacentTopicCost(placements, topicGroups) {
  let cost = 0;
  for (const group of topicGroups.values()) {
    for (let index = 1; index < group.length; index += 1) {
      if (placements[group[index].key] - placements[group[index - 1].key] === 1) cost += 3;
    }
  }
  return cost;
}

function evaluatePlacements(placements, sessions, scenario, topicGroups) {
  const days = buildDayStates(placements, sessions, scenario);
  const stats = utilizationStats(days);
  const idealCost = sessions.reduce((sum, session) => sum + Math.abs(placements[session.key] - session.idealDay) * 7, 0);
  const cost = stats.overflowMinutes * 1000
    + stats.coefficient * 1200
    + stats.spreadMinutes * 6
    + idealCost
    + adjacentTopicCost(placements, topicGroups)
    + clusteredExamCost(days);
  return { cost, days, stats };
}

function movementBounds(session, placements, topicGroups) {
  const group = topicGroups.get(`${session.examId}:${session.topicId}`);
  const index = group.findIndex((item) => item.key === session.key);
  const lower = index === 0 ? 1 : placements[group[index - 1].key] + 1;
  const upperByNext = index === group.length - 1 ? session.examDay : placements[group[index + 1].key] - 1;
  return { lower, upper: Math.min(session.examDay, upperByNext) };
}

function optimizePlacements(sessions, scenario) {
  const topicGroups = groupByTopic(sessions);
  const placements = greedyInitialPlacements(sessions, scenario);
  let current = evaluatePlacements(placements, sessions, scenario, topicGroups);

  for (let pass = 0; pass < 240; pass += 1) {
    let best = null;
    for (const session of sessions) {
      const bounds = movementBounds(session, placements, topicGroups);
      for (let day = bounds.lower; day <= bounds.upper; day += 1) {
        if (day === placements[session.key]) continue;
        const trial = { ...placements, [session.key]: day };
        const evaluation = evaluatePlacements(trial, sessions, scenario, topicGroups);
        if (evaluation.cost < (best?.cost ?? current.cost) - 0.001) {
          best = { key: session.key, day, cost: evaluation.cost, evaluation };
        }
      }
    }
    if (!best) break;
    placements[best.key] = best.day;
    current = best.evaluation;
  }
  return { placements, evaluation: current };
}

function roundOne(value) {
  return Math.round(value * 10) / 10;
}

function spacingReport(scheduledSessions) {
  const byTopic = new Map();
  for (const session of scheduledSessions) {
    const key = `${session.examId}:${session.topicId}`;
    if (!byTopic.has(key)) byTopic.set(key, []);
    byTopic.get(key).push(session);
  }
  let reviewCount = 0;
  let laterDayCount = 0;
  let sameDayCollisions = 0;
  for (const sessions of byTopic.values()) {
    const ordered = [...sessions].sort((a, b) => a.unit - b.unit);
    const firstDay = ordered[0]?.day ?? 0;
    const seenDays = new Set();
    for (const session of ordered) {
      if (seenDays.has(session.day)) sameDayCollisions += 1;
      seenDays.add(session.day);
      if (session.unit > 0) {
        reviewCount += 1;
        if (session.day > firstDay) laterDayCount += 1;
      }
    }
  }
  const laterRatio = reviewCount ? laterDayCount / reviewCount : 1;
  const collisionRatio = reviewCount ? sameDayCollisions / reviewCount : 0;
  return {
    reviewCount,
    laterDayCount,
    sameDayCollisions,
    score: Math.round(100 * (laterRatio * 0.75 + (1 - collisionRatio) * 0.25))
  };
}

export function planSpacedSplit(input = JUDGE_CRUNCH_SCENARIO) {
  const scenario = validateScenario(input);
  const sessions = sessionsForScenario(scenario);
  const optimized = optimizePlacements(sessions, scenario);
  const days = buildDayStates(optimized.placements, sessions, scenario);
  const scheduledSessions = days.flatMap((day) => day.sessions);
  const stats = utilizationStats(days);

  const requiredMinutes = scenario.exams.reduce((sum, exam) => (
    sum + exam.topics.reduce((topicSum, topic) => topicSum + topic.minutes, 0)
  ), 0);
  const scheduledMinutes = scheduledSessions.reduce((sum, session) => sum + session.minutes, 0);
  const completionPercent = roundOne((scheduledMinutes / requiredMinutes) * 100);
  const balanceScore = Math.max(0, Math.round(100 * (1 - stats.coefficient)));
  const spacing = spacingReport(scheduledSessions);
  const verdictPass = completionPercent >= 100 && stats.overloadedDays.length === 0 && balanceScore >= 70 && spacing.score >= 85;

  return {
    scenario: {
      id: scenario.id,
      title: scenario.title,
      days: scenario.days,
      sessionMinutes: scenario.sessionMinutes,
      exams: scenario.exams.map((exam) => ({
        id: exam.id,
        name: exam.name,
        examDay: exam.examDay,
        minutes: exam.topics.reduce((sum, topic) => sum + topic.minutes, 0)
      }))
    },
    days,
    sessions: scheduledSessions,
    verdict: {
      status: verdictPass ? 'pass' : 'review',
      label: verdictPass ? 'Balanced and complete' : 'Needs schedule review',
      completionPercent,
      balanceScore,
      spacingScore: spacing.score,
      requiredMinutes,
      scheduledMinutes,
      sessionCount: scheduledSessions.length,
      activeDays: days.filter((day) => day.scheduledMinutes > 0).length,
      peakMinutes: stats.peakMinutes,
      lightestMinutes: stats.lightestMinutes,
      spreadMinutes: stats.spreadMinutes,
      meanUtilization: roundOne(stats.meanUtilization),
      overloadedDays: stats.overloadedDays,
      laterDayReviews: spacing.laterDayCount,
      reviewCount: spacing.reviewCount,
      sameDayCollisions: spacing.sameDayCollisions
    }
  };
}
