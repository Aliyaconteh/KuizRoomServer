const bcrypt = require("bcrypt");
const { supabaseAdmin } = require("../../config/supabase.config");

const SUPER_ADMIN_EMAIL = "officialkuizroom@gmail.com";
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
        title: quiz.title,
        description: quiz.description,
        created_at: quiz.created_at,
        question_count: quiz.questions?.length || 0,
        owner_name: quiz.created_by_name || owner?.username || "Deleted user",
        owner_email: owner?.email || null
      };
    });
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

  async setUserSuspended(userId, isSuspended, actingUser) {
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
