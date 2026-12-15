const { supabaseAdmin } = require("../../config/supabase.config");
const RoomRepository = require("../rooms/room.repository");

function canViewAllLogs(user) {
  return ["researcher", "super_admin"].includes(user?.role);
}

class SyncRepository {
  async getLogs(roomCode, limit = 100, user) {
    const room = await RoomRepository.getRoomByCode(roomCode);
    if (!room) throw new Error("Room not found");
    if (!canViewAllLogs(user) && room.host_id !== user?.id) {
      throw new Error("You do not have access to this room's analysis");
    }

    const logs = [];
    const pageSize = 1000;
    let start = 0;
    while (true) {
      let query = supabaseAdmin
        .from("synchronization_logs")
        .select("id,room_id,player_id,question_id,sync_mode,event_type,delay_level,artificial_delay_ms,latency,predicted_score,server_score,reconciliation_required,score_difference,created_at")
        .eq("room_id", room.id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });

      if (limit !== null) {
        query = query.limit(limit);
      } else {
        query = query.range(start, start + pageSize - 1);
      }

      const { data, error } = await query;
      if (error) throw error;
      logs.push(...(data || []));
      if (limit !== null || (data || []).length < pageSize) break;
      start += pageSize;
    }

    return logs.map((log) => ({
      ...log,
      room_code: room.room_code,
      room_name: room.room_name
    }));
  }

  async getAllLogs(user) {
    const allLogs = [];
    const pageSize = 1000;
    let start = 0;

    while (true) {
      let query = supabaseAdmin
        .from("synchronization_logs")
        .select("id,room_id,player_id,question_id,sync_mode,event_type,delay_level,artificial_delay_ms,latency,predicted_score,server_score,reconciliation_required,score_difference,created_at,rooms!inner(room_code,room_name,host_id)")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(start, start + pageSize - 1);

      if (!canViewAllLogs(user)) {
        query = query.eq("rooms.host_id", user.id);
      }

      const { data, error } = await query;
      if (error) throw error;

      const page = (data || []).map(({ rooms, ...log }) => ({
        ...log,
        room_code: rooms.room_code,
        room_name: rooms.room_name
      }));
      allLogs.push(...page);

      if (page.length < pageSize) break;
      start += pageSize;
    }

    return allLogs;
  }

  async getSummary(roomCode, user) {
    const logs = await this.getLogs(roomCode, null, user);
    return this.calculateSummaryStats(await this.attachServerAnswerResults(logs));
  }

  async getOverview(user) {
    const logs = await this.getAllLogs(user);
    return this.calculateSummaryStats(await this.attachServerAnswerResults(logs));
  }

  async attachServerAnswerResults(logs) {
    const roomIds = [...new Set(logs.map((row) => row.room_id).filter(Boolean))];
    if (!roomIds.length) return logs;

    const answerResults = new Map();
    for (let roomStart = 0; roomStart < roomIds.length; roomStart += 100) {
      const roomBatch = roomIds.slice(roomStart, roomStart + 100);
      let start = 0;
      while (true) {
        const { data, error } = await supabaseAdmin
          .from("answers")
          .select("room_id,player_id,question_id,is_correct")
          .in("room_id", roomBatch)
          .range(start, start + 999);
        if (error) throw error;

        for (const answer of data || []) {
          if (!answer.player_id || !answer.question_id) continue;
          const key = `${answer.room_id}:${answer.player_id}:${answer.question_id}`;
          answerResults.set(key, answer.is_correct == null ? null : Boolean(answer.is_correct));
        }
        if ((data || []).length < 1000) break;
        start += 1000;
      }
    }

    return logs.map((row) => {
      if (!row.player_id || !row.question_id) return { ...row, answer_match: null };
      const key = `${row.room_id}:${row.player_id}:${row.question_id}`;
      return { ...row, answer_match: answerResults.get(key) ?? null };
    });
  }

  calculateSummaryStats(logs) {
    const isAnswerSubmission = (row) => {
      const eventType = String(row.event_type || "answer-submission").toLowerCase().replace(/_/g, "-");
      return ["answer-submission", "submit-answer"].includes(eventType);
    };
    const hasAnswerComparison = (row) => isAnswerSubmission(row) && row.answer_match != null;
    const total = logs.length;
    if (total === 0) {
      return {
        totalEvents: 0,
        successfulSubmissions: 0,
        rejectedSubmissions: 0,
        averageLatencyMs: 0,
        reconciliationCount: 0,
        mismatchCount: 0,
        consistencyRatePct: null,
        byMode: {
          server: { count: 0, averageLatencyMs: 0, reconciliations: 0, consistencyCount: 0, consistentCount: 0, consistencyPct: null },
          optimistic: { count: 0, averageLatencyMs: 0, reconciliations: 0, consistencyCount: 0, consistentCount: 0, consistencyPct: null }
        },
        byDelay: {
          "0ms": { serverLatency: null, optimisticLatency: null, consistencyPct: null, serverConsistencyPct: null, optimisticConsistencyPct: null, serverReconciliations: 0, optimisticReconciliations: 0, sampleCount: 0 },
          "50ms": { serverLatency: null, optimisticLatency: null, consistencyPct: null, serverConsistencyPct: null, optimisticConsistencyPct: null, serverReconciliations: 0, optimisticReconciliations: 0, sampleCount: 0 },
          "100ms": { serverLatency: null, optimisticLatency: null, consistencyPct: null, serverConsistencyPct: null, optimisticConsistencyPct: null, serverReconciliations: 0, optimisticReconciliations: 0, sampleCount: 0 },
          "200ms": { serverLatency: null, optimisticLatency: null, consistencyPct: null, serverConsistencyPct: null, optimisticConsistencyPct: null, serverReconciliations: 0, optimisticReconciliations: 0, sampleCount: 0 }
        }
      };
    }

    const latencySum = logs.reduce((sum, row) => sum + Number(row.latency || 0), 0);
    const successfulSubmissions = logs.filter((row) => row.event_type === "answer-submission").length;
    const rejectedSubmissions = logs.filter((row) => String(row.event_type || "").startsWith("rejected-")).length;
    const optimisticComparisons = logs.filter((row) =>
      (row.sync_mode || "").toLowerCase().includes("optimistic") && hasAnswerComparison(row)
    );
    const mismatchCount = optimisticComparisons.filter((row) => !row.answer_match).length;
    const reconciliationCount = optimisticComparisons.filter((row) => row.reconciliation_required).length;
    const consistencyRatePct = optimisticComparisons.length
      ? Math.round(((optimisticComparisons.length - mismatchCount) / optimisticComparisons.length) * 10000) / 100
      : null;

    const byMode = logs.reduce((acc, row) => {
      const rawMode = (row.sync_mode || "server").toLowerCase();
      const mode = rawMode.includes("optimistic") ? "optimistic" : "server";
      if (!acc[mode]) {
        acc[mode] = { count: 0, latencyTotal: 0, reconciliations: 0, consistencyCount: 0, consistentCount: 0, mismatches: 0 };
      }
      acc[mode].count += 1;
      acc[mode].latencyTotal += Number(row.latency || 0);
      if (hasAnswerComparison(row) && row.reconciliation_required) {
        acc[mode].reconciliations += 1;
      }
      if (mode === "optimistic" && hasAnswerComparison(row)) {
        acc[mode].consistencyCount += 1;
        if (!row.answer_match) acc[mode].mismatches += 1;
      }
      return acc;
    }, {
      server: { count: 0, latencyTotal: 0, reconciliations: 0, consistencyCount: 0, consistentCount: 0, mismatches: 0 },
      optimistic: { count: 0, latencyTotal: 0, reconciliations: 0, consistencyCount: 0, consistentCount: 0, mismatches: 0 }
    });

    Object.keys(byMode).forEach((mode) => {
      const count = byMode[mode].count;
      byMode[mode].averageLatencyMs = count ? Math.round(byMode[mode].latencyTotal / count) : 0;
      byMode[mode].consistentCount = byMode[mode].consistencyCount - byMode[mode].mismatches;
      byMode[mode].consistencyPct = mode === "optimistic" && byMode[mode].consistencyCount
        ? Math.round(((byMode[mode].consistencyCount - byMode[mode].mismatches) / byMode[mode].consistencyCount) * 10000) / 100
        : null;
      delete byMode[mode].latencyTotal;
      delete byMode[mode].mismatches;
    });

    const delayBuckets = ["0ms", "50ms", "100ms", "200ms"];
    const byDelay = {};
    delayBuckets.forEach((d) => {
      byDelay[d] = {
        serverCount: 0,
        serverLatencyTotal: 0,
        serverReconciliations: 0,
        optimisticCount: 0,
        optimisticLatencyTotal: 0,
        optimisticConsistencyCount: 0,
        optimisticConsistentCount: 0,
        optimisticMismatches: 0,
        optimisticReconciliations: 0,
        totalDelayCount: 0
      };
    });

    logs.forEach((row) => {
      const delayMs = Number(row.artificial_delay_ms || 0);
      let bucket = "0ms";
      if (delayMs >= 150) bucket = "200ms";
      else if (delayMs >= 75) bucket = "100ms";
      else if (delayMs >= 25) bucket = "50ms";

      const rawMode = (row.sync_mode || "server").toLowerCase();
      const isOpt = rawMode.includes("optimistic");

      if (byDelay[bucket]) {
        byDelay[bucket].totalDelayCount += 1;
        if (isOpt) {
          byDelay[bucket].optimisticCount += 1;
          byDelay[bucket].optimisticLatencyTotal += Number(row.latency || 0);
          if (hasAnswerComparison(row)) {
            byDelay[bucket].optimisticConsistencyCount += 1;
            if (row.answer_match) byDelay[bucket].optimisticConsistentCount += 1;
            else byDelay[bucket].optimisticMismatches += 1;
            if (row.reconciliation_required) byDelay[bucket].optimisticReconciliations += 1;
          }
        } else {
          byDelay[bucket].serverCount += 1;
          byDelay[bucket].serverLatencyTotal += Number(row.latency || 0);
          if (hasAnswerComparison(row) && row.reconciliation_required) {
            byDelay[bucket].serverReconciliations += 1;
          }
        }
      }
    });

    const formattedByDelay = {};
    delayBuckets.forEach((d) => {
      const item = byDelay[d];
      formattedByDelay[d] = {
        serverLatency: item.serverCount ? Math.round(item.serverLatencyTotal / item.serverCount) : null,
        optimisticLatency: item.optimisticCount ? Math.round(item.optimisticLatencyTotal / item.optimisticCount) : null,
        consistencyPct: item.optimisticConsistencyCount
          ? Math.round(((item.optimisticConsistencyCount - item.optimisticMismatches) / item.optimisticConsistencyCount) * 10000) / 100
          : null,
        serverConsistencyPct: null,
        optimisticConsistencyPct: item.optimisticConsistencyCount
          ? Math.round(((item.optimisticConsistencyCount - item.optimisticMismatches) / item.optimisticConsistencyCount) * 10000) / 100
          : null,
        optimisticComparisonCount: item.optimisticConsistencyCount,
        optimisticConsistentCount: item.optimisticConsistentCount,
        serverReconciliations: item.serverReconciliations,
        optimisticReconciliations: item.optimisticReconciliations,
        sampleCount: item.totalDelayCount
      };
    });

    return {
      totalEvents: total,
      successfulSubmissions,
      rejectedSubmissions,
      averageLatencyMs: total ? Math.round(latencySum / total) : 0,
      reconciliationCount,
      mismatchCount,
      consistencyRatePct,
      byMode,
      byDelay: formattedByDelay
    };
  }
}

module.exports = new SyncRepository();
