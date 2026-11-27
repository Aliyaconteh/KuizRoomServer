const AuthService = require("./auth.service");

class AuthController {
  async signup(req, res) {
    try {
      const { email, password, username } = req.body;

      if (!email || !password || !username) {
        return res.status(400).json({
          success: false,
          errorType: "VALIDATION_ERROR",
          source: "Auth Controller",
          message: "Email, password, and username are required",
          hint: "Please provide all required fields (email, password, username)."
        });
      }

      const data = await AuthService.signup(email, password, username);

      return res.status(201).json({
        success: true,
        data
      });
    } catch (err) {
      console.error("[AUTH_SIGNUP] [ERROR]", err.message);
      const isValidation = err.code === "VALIDATION_ERROR"
        || err.message.includes("already registered")
        || err.message.includes("required");
      const status = err.code === "EMAIL_DELIVERY_FAILED" ? 503 : isValidation ? 400 : 500;
      return res.status(status).json({
        success: false,
        errorType: isValidation ? "VALIDATION_ERROR" : status === 503 ? "EMAIL_DELIVERY_ERROR" : "SERVER_ERROR",
        source: "Auth Service",
        message: isValidation
          ? err.message
          : status === 503
            ? "Unable to send the verification email. Please try again later."
            : "Unable to create the account. Please try again later.",
        hint: isValidation
          ? "Try signing in or using a different email address."
          : status === 503
            ? "Please try again later."
            : "Please try again later."
      });
    }
  }

  async login(req, res) {
    try {
      const { email, password } = req.body;

      if (!email || !password) {
        return res.status(400).json({
          success: false,
          errorType: "VALIDATION_ERROR",
          source: "Auth Controller",
          message: "Email and password are required",
          hint: "Please enter both your email address and password."
        });
      }

      const data = await AuthService.login(email, password);

      return res.json({
        success: true,
        data
      });
    } catch (err) {
      console.error("[AUTH_LOGIN] [ERROR]", err.message);
      const isEmailUnverified = err.code === "EMAIL_NOT_VERIFIED";
      const isSuspended = err.code === "ACCOUNT_SUSPENDED";
      const isAuthError = isEmailUnverified || err.message.includes("Invalid email or password");
      const isValidation = err.code === "VALIDATION_ERROR";
      return res.status(isEmailUnverified || isSuspended ? 403 : isAuthError ? 401 : isValidation ? 400 : 500).json({
        success: false,
        errorType: isEmailUnverified ? "EMAIL_NOT_VERIFIED" : isSuspended ? "ACCOUNT_SUSPENDED" : isAuthError ? "AUTH_ERROR" : isValidation ? "VALIDATION_ERROR" : "SERVER_ERROR",
        source: "Auth Service",
        message: isEmailUnverified || isSuspended || isAuthError || isValidation
          ? err.message
          : "Unable to sign in. Please try again later.",
        hint: isEmailUnverified
          ? "Open the verification link sent to your email, or request a new link."
          : isSuspended
            ? "Contact the administrator if you believe this is a mistake."
          : isAuthError
            ? "Please check your email and password and try again."
            : isValidation
              ? "Please provide a valid email and password."
              : "Please try again later."
      });
    }
  }

  async verifyEmail(req, res) {
    try {
      const data = await AuthService.verifyEmail(req.body?.token);
      return res.json({ success: true, data });
    } catch (err) {
      console.error("[AUTH_EMAIL_VERIFY] [ERROR]", err.message);
      const invalidLink = err.message === "Verification link is invalid or expired";
      return res.status(invalidLink ? 400 : 500).json({
        success: false,
        message: invalidLink ? err.message : "Unable to verify email. Please try again later."
      });
    }
  }

  async resendVerificationEmail(req, res) {
    try {
      await AuthService.resendVerificationEmail(req.body?.email);
      return res.json({
        success: true,
        message: "If the address belongs to an unverified account, a new verification link has been sent."
      });
    } catch (err) {
      console.error("[AUTH_EMAIL_RESEND] [ERROR]", err.message);
      const status = err.code === "EMAIL_DELIVERY_FAILED" ? 503 : 500;
      return res.status(status).json({
        success: false,
        message: status === 503
          ? "Unable to send verification email. Please try again later."
          : "Unable to resend verification email. Please try again later."
      });
    }
  }

  async googleLogin(req, res) {
    try {
      const { accessToken } = req.body;

      if (!accessToken) {
        return res.status(400).json({
          success: false,
          errorType: "VALIDATION_ERROR",
          source: "Auth Controller",
          message: "Google access token is required"
        });
      }

      const data = await AuthService.loginWithGoogle(accessToken);

      return res.json({
        success: true,
        data
      });
    } catch (err) {
      console.error("[GOOGLE_AUTH] [ERROR]", err.message);
      const suspended = err.code === "ACCOUNT_SUSPENDED";
      return res.status(suspended ? 403 : 401).json({
        success: false,
        errorType: suspended ? "ACCOUNT_SUSPENDED" : "AUTH_ERROR",
        source: "Google Auth Service",
        message: suspended ? err.message : "Google sign-in failed. Please try again."
      });
    }
  }

  async me(req, res) {
    try {
      return res.json({
        success: true,
        data: req.user
      });
    } catch (err) {
      return res.status(500).json({
        success: false,
        message: err.message
      });
    }
  }

  async updateProfile(req, res) {
    try {
      const { username } = req.body;
      const data = await AuthService.updateProfile(req.user.id, username);
      return res.json({ success: true, data });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  }

  async changePassword(req, res) {
    try {
      const { currentPassword, newPassword } = req.body;
      const data = await AuthService.changePassword(req.user.id, currentPassword, newPassword);
      return res.json({ success: true, data });
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
  }

  async getStats(req, res) {
    try {
      const userId = req.user?.id;
      const username = req.user?.username;

      const { supabaseAdmin } = require("../../config/supabase.config");

      if (["researcher", "super_admin"].includes(req.user?.role)) {
        const [
          { count: gamesPlayed, error: gamesError },
          { count: quizzesCreated, error: quizzesError }
        ] = await Promise.all([
          supabaseAdmin
            .from("rooms")
            .select("id", { count: "exact", head: true })
            .eq("status", "finished"),
          supabaseAdmin
            .from("quizzes")
            .select("id", { count: "exact", head: true })
        ]);
        if (gamesError) throw gamesError;
        if (quizzesError) throw quizzesError;

        return res.json({
          success: true,
          data: {
            gamesPlayed: gamesPlayed || 0,
            gamesHosted: 0,
            quizzesCreated: quizzesCreated || 0,
            wins: 0,
            podiums: 0,
            totalPoints: 0,
            avgScore: 0,
            history: []
          }
        });
      }

      // Count created quizzes
      const { count: quizCount, error: quizError } = await supabaseAdmin
        .from("quizzes")
        .select("id", { count: "exact", head: true })
        .eq("created_by", userId);
      if (quizError) throw quizError;

      const { count: hostedGamesCount, error: hostedGamesError } = await supabaseAdmin
        .from("rooms")
        .select("id", { count: "exact", head: true })
        .eq("host_id", userId)
        .eq("status", "finished");
      if (hostedGamesError) throw hostedGamesError;

      // Find the player's session records without relying on an unsupported
      // relationship alias in Supabase's schema cache.
      const { data: playerRows, error: playerError } = await supabaseAdmin
        .from("room_players")
        .select("id")
        .eq("user_id", userId);
      if (playerError) throw playerError;

      const playerIds = (playerRows || []).map((row) => row.id);
      const { data: sessionRows, error: sessionError } = playerIds.length
        ? await supabaseAdmin
            .from("session_results")
            .select("id, room_id, score, rank, created_at")
            .in("player_id", playerIds)
            .order("created_at", { ascending: false })
        : { data: [], error: null };
      if (sessionError) throw sessionError;

      const roomIds = [...new Set((sessionRows || []).map((row) => row.room_id).filter(Boolean))];
      const { data: rooms, error: roomsError } = roomIds.length
        ? await supabaseAdmin
            .from("rooms")
            .select("id, room_code, room_name")
            .in("id", roomIds)
        : { data: [], error: null };
      if (roomsError) throw roomsError;

      const roomMap = new Map((rooms || []).map((room) => [room.id, room]));
      const gamesPlayed = sessionRows ? sessionRows.length : 0;
      const wins = sessionRows ? sessionRows.filter((r) => r.rank === 1).length : 0;
      const podiums = sessionRows ? sessionRows.filter((r) => r.rank >= 1 && r.rank <= 3).length : 0;
      const totalPoints = sessionRows ? sessionRows.reduce((sum, r) => sum + Number(r.score || 0), 0) : 0;
      const avgScore = gamesPlayed ? Math.round(totalPoints / gamesPlayed) : 0;

      const history = (sessionRows || []).slice(0, 20).map((row) => {
        const room = roomMap.get(row.room_id);
        return {
          id: row.id,
          roomCode: room?.room_code || "N/A",
          roomName: room?.room_name || "Multiplayer Session",
          score: Number(row.score || 0),
          rank: row.rank || "-",
          playedAt: row.created_at
        };
      });

      return res.json({
        success: true,
        data: {
          gamesPlayed,
          gamesHosted: hostedGamesCount || 0,
          quizzesCreated: quizCount || 0,
          wins,
          podiums,
          totalPoints,
          avgScore,
          history
        }
      });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  }
}

module.exports = new AuthController();
