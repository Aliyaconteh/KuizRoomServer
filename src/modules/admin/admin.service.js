const bcrypt = require("bcrypt");
const { supabaseAdmin } = require("../../config/supabase.config");
const QuizRepository = require("../quizzes/quiz.repository");

const SUPER_ADMIN_EMAIL = "officialkuizroom@gmail.com";
const ADMIN_TERMINATION_REASON = "This quiz was stopped by an administrator for administrative reasons.";
const USER_FIELDS = "id, username, email, role, is_suspended, created_at";

function requestError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

class AdminService {
  async listUsers() {
    const { data, error } = await supabaseAdmin
      .from("users")
      .select(USER_FIELDS)
      .order("created_at", { ascending: false });

    if (error) throw error;

    return data.map((user) => ({
      ...user,
      role: user.email?.trim().toLowerCase() === SUPER_ADMIN_EMAIL ? "super_admin" : user.role
    }));
  }

  async getUserDetails(userId) {
    if (typeof userId !== "string" || !userId.trim()) {
      throw requestError("A valid user ID is required", 400);
    }

    const { data: user, error: userError } = await supabaseAdmin
      .from("users")
      .select("id, username, email, role, is_suspended, email_verified, password_hash, created_at")
      .eq("id", userId)
      .maybeSingle();

    if (userError) throw userError;
    if (!user) throw requestError("User account not found", 404);

    const { data: quizzes, error: quizError } = await supabaseAdmin
      .from("quizzes")
      .select("id, title, description, created_by_name, created_at, questions(id)")
      .eq("created_by", userId)
      .order("created_at", { ascending: false });

    if (quizError) throw quizError;

    const { password_hash: passwordHash, ...safeUser } = user;
    return {
      ...safeUser,
      role: user.email?.trim().toLowerCase() === SUPER_ADMIN_EMAIL ? "super_admin" : user.role,
      has_password: Boolean(passwordHash),
      quizzes: (quizzes || []).map((quiz) => ({
        ...quiz,
        question_count: quiz.questions?.length || 0
      }))
    };
  }

  async listQuizzes() {
    const { data: quizzes, error } = await supabaseAdmin
      .from("quizzes")
      .select("id, title, description, created_by, created_by_name, created_at, questions(id)")
      .order("created_at", { ascending: false });

    if (error) throw error;

    const ownerIds = [...new Set((quizzes || []).map((quiz) => quiz.created_by).filter(Boolean))];
    const ownersById = new Map();
    if (ownerIds.length) {
      const { data: owners, error: ownersError } = await supabaseAdmin
        .from("users")
        .select("id, username, email")
        .in("id", ownerIds);

      if (ownersError) throw ownersError;
      for (const owner of owners || []) ownersById.set(owner.id, owner);
    }

    return (quizzes || []).map((quiz) => {
      const owner = ownersById.get(quiz.created_by);
      return {
        id: quiz.id,
        owner_id: quiz.created_by,
        title: quiz.title,
        description: quiz.description,
        created_at: quiz.created_at,
        question_count: quiz.questions?.length || 0,
        owner_name: quiz.created_by_name || owner?.username || "Deleted user",
        owner_email: owner?.email || null
      };
    });
  }

  async getQuizDetails(quizId) {
    if (typeof quizId !== "string" || !quizId.trim()) {
      throw requestError("A valid quiz ID is required", 400);
    }

    let quiz;
    try {
      quiz = await QuizRepository.getQuizWithQuestions(quizId);
    } catch (error) {
      if (error.code === "PGRST116") throw requestError("Quiz not found", 404);
      throw error;
    }

    let owner = null;
    if (quiz.created_by) {
      const { data, error } = await supabaseAdmin
        .from("users")
        .select("username, email")
        .eq("id", quiz.created_by)
        .maybeSingle();

      if (error) throw error;
      owner = data;
    }

    return {
      ...quiz,
      owner_name: quiz.created_by_name || owner?.username || "Deleted user",
      owner_email: owner?.email || null
    };
  }

  async getOverview() {
    const [
      users,
      quizzes,
      activeRooms,
      waitingRooms,
      finishedRooms,
      synchronizationEvents
    ] = await Promise.all([
      supabaseAdmin.from("users").select("id", { count: "exact", head: true }),
      supabaseAdmin.from("quizzes").select("id", { count: "exact", head: true }),
      supabaseAdmin.from("rooms").select("id", { count: "exact", head: true }).eq("status", "active"),
      supabaseAdmin.from("rooms").select("id", { count: "exact", head: true }).eq("status", "waiting"),
      supabaseAdmin.from("rooms").select("id", { count: "exact", head: true }).eq("status", "finished"),
      supabaseAdmin.from("synchronization_logs").select("id", { count: "exact", head: true })
    ]);

    for (const result of [users, quizzes, activeRooms, waitingRooms, finishedRooms, synchronizationEvents]) {
      if (result.error) throw result.error;
    }

    return {
      users: users.count || 0,
      quizzes: quizzes.count || 0,
      activeRooms: activeRooms.count || 0,
      waitingRooms: waitingRooms.count || 0,
      finishedRooms: finishedRooms.count || 0,
      synchronizationEvents: synchronizationEvents.count || 0
    };
  }

  async listActiveRooms() {
    const { data: rooms, error } = await supabaseAdmin
      .from("rooms")
      .select("id, room_code, room_name, host_id, status, sync_mode, delay_ms, created_at")
      .in("status", ["waiting", "active"])
      .order("created_at", { ascending: false })
      .limit(500);

    if (error) throw error;
    if (!rooms?.length) return [];

    const roomIds = rooms.map((room) => room.id);
    const hostIds = [...new Set(rooms.map((room) => room.host_id).filter(Boolean))];
    const [hostsResult, playersResult] = await Promise.all([
      hostIds.length
        ? supabaseAdmin.from("users").select("id, username, email").in("id", hostIds)
        : Promise.resolve({ data: [], error: null }),
      supabaseAdmin.from("room_players").select("room_id").in("room_id", roomIds)
    ]);

    if (hostsResult.error) throw hostsResult.error;
    if (playersResult.error) throw playersResult.error;

    const hostsById = new Map((hostsResult.data || []).map((host) => [host.id, host]));
    const playerCounts = new Map();
    for (const player of playersResult.data || []) {
      playerCounts.set(player.room_id, (playerCounts.get(player.room_id) || 0) + 1);
    }

    return rooms.map((room) => {
      const host = hostsById.get(room.host_id);
      return {
        ...room,
        host_name: host?.username || "Unknown host",
        host_email: host?.email || null,
        player_count: playerCounts.get(room.id) || 0
      };
    });
  }

  async listSynchronizationLogs(limit = 100) {
    const boundedLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const { data, error } = await supabaseAdmin
      .from("synchronization_logs")
      .select("id, sync_mode, event_type, delay_level, artificial_delay_ms, latency, predicted_score, server_score, reconciliation_required, score_difference, created_at, rooms!inner(room_code, room_name)")
      .order("created_at", { ascending: false })
      .limit(boundedLimit);

    if (error) throw error;
    return (data || []).map(({ rooms, ...log }) => ({
      ...log,
      room_code: rooms.room_code,
      room_name: rooms.room_name
    }));
  }

  async deleteQuiz(quizId) {
    if (typeof quizId !== "string" || !quizId.trim()) {
      throw requestError("A valid quiz ID is required", 400);
    }

    const { data: quiz, error } = await supabaseAdmin
      .from("quizzes")
      .select("id")
      .eq("id", quizId)
      .maybeSingle();

    if (error) throw error;
    if (!quiz) throw requestError("Quiz not found", 404);

    const { data: activeRoom, error: roomError } = await supabaseAdmin
      .from("rooms")
      .select("id")
      .eq("quiz_id", quizId)
      .eq("status", "active")
      .limit(1)
      .maybeSingle();

    if (roomError) throw roomError;
    if (activeRoom) {
      throw requestError("This quiz is being used by an active room. Finish the room before deleting the quiz.", 409);
    }

    return QuizRepository.deleteQuiz(quizId);
  }

  async terminateRoom(roomCode, io) {
    if (typeof roomCode !== "string" || !roomCode.trim()) {
      throw requestError("A valid room code is required", 400);
    }

    const normalizedCode = roomCode.trim().toUpperCase();
    const { data: room, error: roomError } = await supabaseAdmin
      .from("rooms")
      .select("id, room_code, room_name, host_id, status")
      .eq("room_code", normalizedCode)
      .maybeSingle();

    if (roomError) throw roomError;
    if (!room) throw requestError("Room not found", 404);
    if (room.status === "waiting") {
      const { data: closedRoom, error: closeError } = await supabaseAdmin
        .from("rooms")
        .update({ status: "finished" })
        .eq("id", room.id)
        .eq("status", "waiting")
        .select("id, room_code, room_name, status")
        .maybeSingle();

      if (closeError) throw closeError;
      if (!closedRoom) throw requestError("The room is no longer waiting", 409);

      io?.to(normalizedCode).emit("room:closed", {
        roomCode: normalizedCode,
        roomName: room.room_name,
        reason: "This room was closed by an administrator because it was not started."
      });
      return closedRoom;
    }

    if (room.status !== "active") {
      throw requestError("Only a waiting or active room can be stopped", 409);
    }

    const gameHandler = io?.gameHandler;
    if (gameHandler?.hasActiveGame(normalizedCode)) {
      const completed = await gameHandler.terminateRoom(normalizedCode, ADMIN_TERMINATION_REASON);
      if (!completed) throw new Error("Unable to complete the active game cleanly");

      const { data: finishedRoom, error } = await supabaseAdmin
        .from("rooms")
        .select("id, room_code, room_name, status")
        .eq("id", room.id)
        .single();

      if (error) throw error;
      return finishedRoom;
    }

    const { data: players, error: playersError } = await supabaseAdmin
      .from("room_players")
      .select("id, user_id, username, score, joined_at")
      .eq("room_id", room.id)
      .order("score", { ascending: false })
      .order("joined_at", { ascending: true });

    if (playersError) throw playersError;

    const leaderboard = (players || []).map((player, index) => ({
      id: player.id,
      rank: index + 1,
      username: player.username,
      score: Number(player.score || 0)
    }));

    const { data: finishedRoom, error: updateError } = await supabaseAdmin
      .from("rooms")
      .update({ status: "finished" })
      .eq("id", room.id)
      .eq("status", "active")
      .select("id, room_code, room_name, status")
      .maybeSingle();

    if (updateError) throw updateError;
    if (!finishedRoom) throw requestError("The room is no longer active", 409);

    const endedAt = new Date().toISOString();
    const { error: sessionError } = await supabaseAdmin
      .from("game_sessions")
      .update({ status: "ended", ended_at: endedAt })
      .eq("room_id", room.id)
      .eq("status", "running");

    if (sessionError) throw sessionError;

    if (leaderboard.length) {
      const { error: resultsError } = await supabaseAdmin
        .from("session_results")
        .insert(leaderboard.map((player, index) => ({
          room_id: room.id,
          player_id: player.id,
          user_id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(players[index].user_id || "")
            ? players[index].user_id
            : null,
          score: player.score,
          rank: player.rank
        })));

      if (resultsError) throw resultsError;
    }

    io?.to(normalizedCode).emit("game:finished", {
      roomCode: normalizedCode,
      scores: leaderboard,
      leaderboard,
      terminatedByAdmin: true,
      terminationReason: ADMIN_TERMINATION_REASON,
      hostId: room.host_id
    });

    return finishedRoom;
  }

  async addUser({ username, email, password }) {
    const normalizedUsername = typeof username === "string" ? username.trim() : "";
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

    if (!normalizedUsername || normalizedUsername.length > 32) {
      throw requestError("Username must be between 1 and 32 characters", 400);
    }
    if (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      throw requestError("Enter a valid email address", 400);
    }
    if (normalizedEmail === SUPER_ADMIN_EMAIL) {
      throw requestError("The system administrator account cannot be recreated", 400);
    }
    if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
      throw requestError("Password must be between 8 and 72 bytes", 400);
    }

    const { data: existingUser, error: lookupError } = await supabaseAdmin
      .from("users")
      .select("id")
      .eq("email", normalizedEmail)
      .maybeSingle();

    if (lookupError) throw lookupError;
    if (existingUser) throw requestError("An account already exists for this email", 409);

    const passwordHash = await bcrypt.hash(password, 10);
    const { data, error } = await supabaseAdmin
      .from("users")
      .insert({
        username: normalizedUsername,
        email: normalizedEmail,
        password_hash: passwordHash,
        email_verified: true,
        is_suspended: false,
        role: "host"
      })
      .select(USER_FIELDS)
      .single();

    if (error?.code === "23505") throw requestError("An account already exists for this email", 409);
    if (error) throw error;
    return data;
  }

  async setUserSuspended(userId, isSuspended, actingUser, io) {
    if (typeof isSuspended !== "boolean") {
      throw requestError("is_suspended must be true or false", 400);
    }
    const user = await this.getManageableUser(userId, actingUser);
    if (!user) throw requestError("User account not found", 404);

    const { data, error } = await supabaseAdmin
      .from("users")
      .update({ is_suspended: isSuspended })
      .eq("id", userId)
      .select(USER_FIELDS)
      .single();

    if (error) throw error;

    if (isSuspended && io?.sockets?.sockets) {
      const suspensionMessage = `This account has been suspended. Contact officialkuizroom@gmail.com for assistance.`;
      for (const socket of io.sockets.sockets.values()) {
        if (String(socket.user?.userId) !== String(userId)) continue;
        socket.emit("account:suspended", { message: suspensionMessage });
        setTimeout(() => socket.disconnect(true), 500);
      }
    }

    return data;
  }

  async deleteUser(userId, actingUser) {
    const user = await this.getManageableUser(userId, actingUser);
    if (!user) throw requestError("User account not found", 404);

    const { data, error } = await supabaseAdmin
      .from("users")
      .delete()
      .eq("id", userId)
      .select("id")
      .maybeSingle();

    if (error) throw error;
    if (!data) throw requestError("User account not found", 404);
    return { id: data.id };
  }

  async getManageableUser(userId, actingUser) {
    if (typeof userId !== "string" || !userId.trim()) {
      throw requestError("A valid user ID is required", 400);
    }
    if (userId === actingUser?.id) {
      throw requestError("You cannot suspend or delete your own account", 400);
    }

    const { data: user, error } = await supabaseAdmin
      .from("users")
      .select("id, email, role")
      .eq("id", userId)
      .maybeSingle();

    if (error) throw error;
    if (user?.role === "super_admin" || user?.email?.trim().toLowerCase() === SUPER_ADMIN_EMAIL) {
      throw requestError("The system administrator account cannot be changed", 403);
    }
    return user;
  }

  async addResearcher(email) {
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      const error = new Error("Enter a valid email address");
      error.status = 400;
      throw error;
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail === SUPER_ADMIN_EMAIL) {
      const error = new Error("The system administrator cannot be added as a researcher");
      error.status = 400;
      throw error;
    }

    const { data: user, error: lookupError } = await supabaseAdmin
      .from("users")
      .select("id, email, role")
      .eq("email", normalizedEmail)
      .maybeSingle();

    if (lookupError) throw lookupError;
    if (!user) {
      const error = new Error("No account exists for this email. Ask the person to register first.");
      error.status = 404;
      throw error;
    }
    if (user.role !== "host" && user.role !== "researcher") {
      const error = new Error("Only a host account can be granted researcher access");
      error.status = 400;
      throw error;
    }

    const { data, error } = await supabaseAdmin
      .from("users")
      .update({ role: "researcher" })
      .eq("id", user.id)
      .select(USER_FIELDS)
      .single();

    if (error) throw error;
    return data;
  }

  async removeResearcher(userId) {
    if (typeof userId !== "string" || !userId.trim()) {
      const error = new Error("A user ID is required");
      error.status = 400;
      throw error;
    }

    const { data: user, error: lookupError } = await supabaseAdmin
      .from("users")
      .select("id, email, role")
      .eq("id", userId)
      .maybeSingle();

    if (lookupError) throw lookupError;
    if (!user || user.role !== "researcher" || user.email?.trim().toLowerCase() === SUPER_ADMIN_EMAIL) {
      const error = new Error("Researcher account not found");
      error.status = 404;
      throw error;
    }

    const { data, error } = await supabaseAdmin
      .from("users")
      .update({ role: "host" })
      .eq("id", userId)
      .eq("role", "researcher")
      .select(USER_FIELDS)
      .single();

    if (error) throw error;
    return data;
  }
}

module.exports = new AdminService();
