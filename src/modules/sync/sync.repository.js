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
        .select("id,sync_mode,event_type,delay_level,artificial_delay_ms,latency,predicted_score,server_score,reconciliation_required,score_difference,created_at")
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
        .select("id,sync_mode,event_type,delay_level,artificial_delay_ms,latency,predicted_score,server_score,reconciliation_required,score_difference,created_at,rooms!inner(room_code,room_name,host_id)")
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
    return this.calculateSummaryStats(logs);
  }

  async getOverview(user) {
    const logs = await this.getAllLogs(user);
    return this.calculateSummaryStats(logs);
  }

  calculateSummaryStats(logs) {
    const isAnswerSubmission = (row) =>
      row.event_type === "answer-submission" || row.event_type === "submit-answer";
    const hasScoreComparison = (row) =>
      isAnswerSubmission(row) && row.predicted_score != null && row.server_score != null;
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
          server: { count: 0, averageLatencyMs: 0, reconciliations: 0, consistencyCount: 0, consistencyPct: null },
          optimistic: { count: 0, averageLatencyMs: 0, reconciliations: 0, consistencyCount: 0, consistencyPct: null }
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
      (row.sync_mode || "").toLowerCase().includes("optimistic") &&
      hasScoreComparison(row)
    );
    const mismatchCount = optimisticComparisons.filter((row) =>
      Number(row.predicted_score) !== Number(row.server_score)
    ).length;
    const reconciliationCount = optimisticComparisons.filter((row) => row.reconciliation_required).length;
    const consistencyRatePct = optimisticComparisons.length
      ? Math.round(((optimisticComparisons.length - mismatchCount) / optimisticComparisons.length) * 10000) / 100
      : null;

    const byMode = logs.reduce((acc, row) => {
      const rawMode = (row.sync_mode || "server").toLowerCase();
      const mode = rawMode.includes("optimistic") ? "optimistic" : "server";
      if (!acc[mode]) {
        acc[mode] = { count: 0, latencyTotal: 0, reconciliations: 0, consistencyCount: 0, mismatches: 0 };
      }
      acc[mode].count += 1;
      acc[mode].latencyTotal += Number(row.latency || 0);
      if (mode === "optimistic" && hasScoreComparison(row)) {
        acc[mode].consistencyCount += 1;
        if (Number(row.predicted_score) !== Number(row.server_score)) acc[mode].mismatches += 1;
        if (row.reconciliation_required) acc[mode].reconciliations += 1;
      }
      return acc;
    }, {
      server: { count: 0, latencyTotal: 0, reconciliations: 0, consistencyCount: 0, mismatches: 0 },
      optimistic: { count: 0, latencyTotal: 0, reconciliations: 0, consistencyCount: 0, mismatches: 0 }
    });

    Object.keys(byMode).forEach((mode) => {
      const count = byMode[mode].count;
      byMode[mode].averageLatencyMs = count ? Math.round(byMode[mode].latencyTotal / count) : 0;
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
          if (hasScoreComparison(row)) {
            byDelay[bucket].optimisticConsistencyCount += 1;
            if (Number(row.predicted_score) !== Number(row.server_score)) byDelay[bucket].optimisticMismatches += 1;
            if (row.reconciliation_required) byDelay[bucket].optimisticReconciliations += 1;
          }
        } else {
          byDelay[bucket].serverCount += 1;
          byDelay[bucket].serverLatencyTotal += Number(row.latency || 0);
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
